/**
 * MM1 on the MM2 engine, dev view (round R1): MM1's own walker picture (the EGA wall sets decoded from the user's WALLPIX.DTA, `?game=mm1` in the walker)
 * driven from the MM2 engine's pose; the screen numbers are MM1's, so the walker's MM1 map is the same geometry. Imported lazily by the entry's `viewFactory`.
 * R4: a new game goes through MM2's own front end (title, creation, roster screen: the user's choice for this mode); while the engine is in its 'front'
 * mode the view hands the picture and the input to MM2's original-mode surface (tools/mm-classic/mm2/view.ts), which draws the front end from the user's
 * MM2 files. Back in play the MM1 walker picture returns.
 * R8 (`m1m2-play-screen`): play is on that same MM2 screen too (options, event text, services, encounter prompt, battle, game over, M = the auto-map);
 * only its 3D window and monster box take this mode's pictures, through the screen's optional hooks (`Mm2OriginalHooks`). The walker key map is gone.
 *
 * R6 (art, design 6): every picture goes through the reviewed-row gate of tables/art.ts (art.ts `gate`; user decision 4):
 * - the view: an area row reviewed with an MM2 pick draws MM2's own view redraw of the square (`viewPicture` on the built world, the `.32` clips with the
 *   picked indoor family substituted, art.ts `familyFile`); otherwise MM1's EGA walker view;
 * - the encounter / battle picture (new in R6): the group's first monster's MM1 picture row; reviewed with an MM2 pick = that `NN.anm`, animated; otherwise
 *   MM1's EGA picture as the game's own `monstpix` draws it (art-pictures.ts). The monster record's byte 0x15 (MM2's slot picture, R4) is never drawn.
 * R6b: a reviewed row may pick the NES version's art (art.ts `ART_NES`): the monster box draws that NES picture, the 3D window the NES game's own view of
 *   the square (art-pictures.ts `nesMonsterPicture` / `nesViewPicture`), both from the user's ROM under data/mm1/nes/ at run time; without the ROM (or
 *   while it loads) the row falls back to MM1's EGA art. NES colours: the NES spec's master palette (hyp).
 * R6d: a reviewed area row may pick the EUR or JP SNES edition's own first-person view (art.ts `ART_SNES` / `JP_VIEW`): the game's view routine on the 65816 harness
 *   (tools/mm2/snes/eurview.ts / jpview.ts) with the built world's walls swapped in, from the user's ROM under data/mm2/snes[-jp]/; without the ROM (or while it
 *   boots) the row falls back to MM1's EGA walker.
 * R6c: a reviewed monster row may pick the MM2 Japanese SNES edition's art (art.ts `ART_JP`): the monster box draws that edition's picture (the game's own
 *   decoder on the 65816 interpreter, art-pictures.ts `jpMonsterPicture`) from the user's ROM under data/mm2/snes-jp/ at run time; without the ROM (or while it
 *   loads) the row falls back to MM1's EGA art. Area rows have no JP view.
 * Pictures are read from the user's files over the dev server (`/data/...`) and kept in memory only; while one loads, the EGA path shows.
 * R5e: F7 at the front end cycles the HP-per-level setting (hp-option.ts; the entry's `m1m2hp` command), kept in the title store and applied to each new game.
 */
import { Mm2Engine, viewPicture, type Mm2State } from '../mm2/remake/engine';
import { loadMM1View } from '../walker/games-mm';
import type { Mm2OriginalHooks } from '../mm-classic/mm2/view';
import type { ViewContext, ViewSurface } from '../remake/registry';
import { decodeImage32, type Image32File } from '../mm2/image32';
import type { AnmParsed } from '../mm2/anm';
import { paintBlits } from '../mm-classic/mm2/view3d';
import { animFrame } from '../mm-classic/mm2/presenter';
import { ART_ROWS } from './tables/art';
import { areaArt, monsterArt, reviewedCount, withRom, AREA_OVERLAND, JP_VIEW, JP_VIEW_SCREENS, type ArtRow } from './art';
import { egaMonsterPicture, anmPicture, anmFromBytes, mm2ViewPicture, nesMonsterPicture, nesViewPicture, jpMonsterPicture, eurViewPicture, jpViewPicture, EUR_ROM_DIR, EUR_ROM_FILE, NES_ROM_DIR, NES_ROM_FILE, JP_ROM_DIR, JP_ROM_FILE, type Rgba } from './art-pictures';
import { parseInes, type NesRom } from '../mm1/nes/rom';
import { EurViewer } from '../mm2/snes/eurview';
import { JpViewer } from '../mm2/snes/jpview';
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
  // R8 (`m1m2-play-screen`): the whole game runs on MM2's original-mode screen (tools/mm-classic/mm2/view.ts: front end, explore options, event text,
  // services, encounter prompt, battle, game over, the auto-map on M), with this mode's pictures in its 3D window and monster box through the screen's
  // optional hooks (`Mm2OriginalHooks`): MM1's EGA walker view (or a reviewed MM2 pick) and MM1's monster picture (or a reviewed MM2 `.anm`)
  let pictureHooks: Mm2OriginalHooks = {};
  const hooks: Mm2OriginalHooks = {
    loadWalker: (level, pose) => loadMM1View(ctx.assetBase, level, pose),
    viewPicture: st => pictureHooks.viewPicture?.(st) ?? 'walker',
    encounterPicture: (st, ms) => pictureHooks.encounterPicture?.(st, ms) ?? null,
  };
  const { surface: screen } = await (await import('../mm-classic/mm2/view')).createMm2OriginalSurface(ctx, undefined, hooks);
  const inFront = () => (ctx.state() as Mm2State).mode === 'front';
  // R7 (play audit): state hooks for headless checks, as MM2's `__mm2Shell` / MM1's `__mm1Shell` (view only; the command goes through the shell)
  (globalThis as unknown as { __m1m2Shell?: unknown }).__m1m2Shell = { state: () => ctx.state() as Mm2State, view: () => Mm2Engine.view(ctx.state() as Mm2State), command: ctx.command };
  const rc = reviewedCount(ROWS);
  ctx.setStatus(`MM1 on the MM2 engine (non-canonical, dev): MM2 rules on MM2's screen; art: ${rc.mm2} of ${rc.total} picture rows MM2, ${rc.nes} NES, ${rc.jp} JP SNES, ${rc.snes} EUR SNES (the rest MM1 EGA)`);

  // ---- R5e: the HP-per-level setting (hp-option.ts), chosen at the front end: `?m1m2hp=` or F7 there, kept in the title store for later new games ----
  const q = parseHpSetting(typeof location !== 'undefined' ? new URLSearchParams(location.search).get('m1m2hp') : null);
  if (q !== null) ctx.store?.set('m1m2hp', HP_SETTINGS[q].id);
  const stored = (): HpSetting => parseHpSetting(ctx.store?.get('m1m2hp')) ?? 0;
  const hpNow = () => hpSettingOf((ctx.state() as Mm2State).ext);
  const hpStatus = (v: HpSetting) => ctx.setStatus(`HP per level: ${HP_SETTINGS[v].label}${inFront() ? ' (F7 at the title changes it for this new game)' : ''}`);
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
  const mm2View = (st: Mm2State, family: number): HTMLCanvasElement | null => {
    const v3 = viewPicture(st);
    if (!v3) return null;
    let byFam = views.get(v3);
    if (!byFam) { byFam = new Map(); views.set(v3, byFam); }
    let c = byFam.get(family);
    if (!c) {
      let missing = false;
      const p = mm2ViewPicture(v3.blits, family === AREA_OVERLAND ? 0 : family, f => { const im = pics(f); if (!im) missing = true; return im; }, (buf, b, im) => { paintBlits(buf, b, im); });
      if (missing) return null;
      c = toCanvas(p); byFam.set(family, c);
    }
    return c;
  };
  // R6b: the NES ROM (loaded once, only when a reviewed row picks NES); null while loading or missing = the EGA fallback
  const nesFetch = fetcher([NES_ROM_DIR + '/']);
  const roms = lazy<number, NesRom>(async () => { const b = await nesFetch(encodeURIComponent(NES_ROM_FILE)); try { return b ? parseInes(b) : null; } catch { return null; } });
  const nesPics = new Map<number, HTMLCanvasElement | null>(), nesViews = new Map<string, HTMLCanvasElement | null>();
  const nesPicture = (id: number): HTMLCanvasElement | null => {
    const rom = roms(0); if (!rom) return null;
    if (!nesPics.has(id)) { const p = nesMonsterPicture(rom, id); nesPics.set(id, p ? toCanvas(p) : null); }
    return nesPics.get(id)!;
  };
  const nesView = (st: Mm2State): HTMLCanvasElement | null => {
    const rom = roms(0); if (!rom) return null;
    const { screen, x, y, facing } = Mm2Engine.view(st).pose, key = `${screen}/${x}/${y}/${facing}`;
    if (!nesViews.has(key)) {
      let c: HTMLCanvasElement | null = null;
      try { const p = nesViewPicture(rom, screen, x, y, facing); c = p ? toCanvas(p) : null; } catch (e) { ctx.setStatus(`art: NES view: ${(e as Error).message}`); }
      if (nesViews.size > 256) nesViews.clear();
      nesViews.set(key, c);
    }
    return nesViews.get(key)!;
  };
  // R6c: the MM2 JP SNES ROM (loaded once, only when a reviewed row picks JP); null while loading or missing = the EGA fallback
  const jpFetch = fetcher([JP_ROM_DIR + '/']);
  const jpRoms = lazy<number, Uint8Array>(async () => jpFetch(encodeURIComponent(JP_ROM_FILE)));
  const jpPics = new Map<number, HTMLCanvasElement | null>();
  const jpPicture = (value: number): HTMLCanvasElement | null => {
    const rom = jpRoms(0); if (!rom) return null;
    if (!jpPics.has(value)) {
      let c: HTMLCanvasElement | null = null;
      try { const p = jpMonsterPicture(rom, value); c = p ? toCanvas(p) : null; } catch (e) { ctx.setStatus(`art: JP picture ${value}: ${(e as Error).message}`); }
      jpPics.set(value, c);
    }
    return jpPics.get(value)!;
  };
  // R6d: the EUR / JP SNES ROMs and their harness viewers (booted once, only when a reviewed area row picks them; the boot takes a few seconds, the old view stays until then)
  const eurFetch = fetcher([EUR_ROM_DIR + '/']), eurViewers = lazy<number, EurViewer>(async () => { const b = await eurFetch(encodeURIComponent(EUR_ROM_FILE)); return b ? new EurViewer(b) : null; });
  const jpViewers = lazy<number, JpViewer>(async () => { const b = await jpFetch(encodeURIComponent(JP_ROM_FILE)); return b ? new JpViewer(b) : null; });
  const snesViews = new Map<string, HTMLCanvasElement | null>();
  const snesView = (st: Mm2State, src: 'snes' | 'jp', value: number): HTMLCanvasElement | null => {
    const viewer = src === 'snes' ? eurViewers(0) : jpViewers(0); if (!viewer) return null;
    const { screen, x, y, facing } = Mm2Engine.view(st).pose, key = `${src}/${value}/${screen}/${x}/${y}/${facing}`;
    if (!snesViews.has(key)) {
      let c: HTMLCanvasElement | null = null;
      try {
        const map = st.world.map.subarray(512 * screen, 512 * screen + 512);
        c = toCanvas(src === 'snes' ? eurViewPicture(viewer as EurViewer, value, map, x, y, facing) : jpViewPicture(viewer as JpViewer, JP_VIEW_SCREENS[value - JP_VIEW] ?? 0, map, x, y, facing));
      } catch (e) { ctx.setStatus(`art: ${src} view: ${(e as Error).message}`); }
      if (snesViews.size > 256) snesViews.clear();
      snesViews.set(key, c);
    }
    return snesViews.get(key)!;
  };
  const blank = document.createElement('canvas'); blank.width = blank.height = 1;   // while MM1's picture loads: an empty box, never MM2's slot picture
  const encounterPicture = (st: Mm2State, ms: number): HTMLCanvasElement | null => {
    const v = Mm2Engine.view(st);
    const id = v.mode === 'prompt' ? v.prompt?.monsters[0]?.id : v.mode === 'battle' ? v.battle?.monsters[0]?.id : undefined;
    if (id === undefined) return null;
    const w = st.world as M1m2World, ma = w.mm1 ? monsterArt(ROWS, w.mm1.exe, id) : null;
    if (!ma) return null;
    // NES / JP pick, no ROM (or loading): EGA; each ROM is fetched only for a pick of its own
    const ch = withRom(ma.choice, ma.choice.src !== 'nes' || roms(0) !== null, ma.choice.src === 'jp' && jpRoms(0) !== null);
    const own = ch.src === 'mm2' ? mm2Picture(ch.value, ms) : ch.src === 'nes' ? nesPicture(ch.value) : ch.src === 'jp' ? jpPicture(ch.value) : null;
    return own ?? egaPicture(w.mm1.exe, ma.img) ?? blank;
  };
  pictureHooks = {
    // the 3D window: a reviewed area row with an MM2 pick = MM2's view redraw with that family; otherwise (and while its files load) MM1's EGA walker
    viewPicture: st => {
      const a0 = areaArt(ROWS, Mm2Engine.view(st).pose.screen), area = withRom(a0, a0.src !== 'nes' || roms(0) !== null, a0.src === 'jp' && jpViewers(0) !== null, a0.src === 'snes' && eurViewers(0) !== null);
      return (area.src === 'mm2' ? mm2View(st, area.value) : area.src === 'nes' ? nesView(st) : area.src === 'snes' || area.src === 'jp' ? snesView(st, area.src, area.value) : null) ?? 'walker';
    },
    // the monster box: MM1's picture row (reviewed MM2 `.anm`, else MM1's EGA picture); while it loads, nothing (never MM2's slot picture byte 0x15)
    encounterPicture,
  };

  if (inFront() && hpNow() !== stored()) ctx.command({ kind: 'm1m2hp', setting: stored() });
  return {
    render(v, frame) { screen.render(v, frame); },
    key(e) { if (hpKey(e)) return true; return screen.key?.(e) ?? false; },
    pointer(e) { screen.pointer?.(e); },
    pick(x, y) { return screen.pick?.(x, y) ?? null; },
    dispose() { screen.dispose(); },
  };
}

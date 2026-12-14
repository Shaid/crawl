/**
 * Wizardry 6's in-shell 3D view: the walker's `Wizardry6View` (the pixel-exact Amiga renderer, `tools/walker/games.ts`) driven from `W6Engine.view().pose` each frame. It draws the
 * static level (a door the engine opened is not drawn open, monsters are not in the scene: TODO `w6-remake-view`). Imported lazily by the entry's `viewFactory`. The loader below
 * is the walker page's `loadWizardry6` (tools/walker/walker.ts) for a given level, without the page's DOM; same files, same construction.
 */
import { PieceBank, DEFAULT_BINDINGS, parseRampPalette, FlatGridLevel, type Pose, type RampPaletteFile } from '@seer-project/dungeon';
import { validateDungeonLevelFile, validateSlotTableFile } from '@seer-project/dungeon/schema';
import type { AtlasMeta } from '@seer-project/core';
import { Wizardry6View, type GameView } from '../../walker/games';
import { fetchJSON, tryFetchJSON, decodePNGToRGBA, loadBank } from '../../walker/bc-loader';
import { shellKeys } from './shell-entry';
import { createWalkerSurface } from '../../remake/walker-surface';
import { W6TriggerState, type W6LevelLinks } from '../movement';
import type { CellPlanes } from '../evaluate-cell';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { W6Engine, type W6State, type W6View } from './engine';
import { screenKey, playScreenOf, drawTop, topInputs } from './screen-view';
import { W6MessageLayer, type W6Live } from './msg-layer';
import type { W6Event } from './engine';
import { exploreRegionAt, SCREEN_PALETTE } from '../screen';

export async function loadW6WalkerView(assetBase: string, levelId: number, pose: Pose): Promise<GameView> {
  const rawLevel = await fetchJSON<unknown>(`${assetBase}/dungeon/level${String(levelId).padStart(2, '0')}.json`);
  const levelFile = validateDungeonLevelFile(rawLevel);
  const unit = levelFile.units[0]!;
  const origin = (rawLevel as { origin?: { x: number; y: number } }).origin ?? { x: 0, y: 0 };
  const w6 = (rawLevel as { w6?: { links?: W6LevelLinks } }).w6;
  const planes: CellPlanes = {
    width: levelFile.cellSpace.kind === 'flat' ? levelFile.cellSpace.width : 16, height: levelFile.cellSpace.kind === 'flat' ? levelFile.cellSpace.height : 16,
    wallA: unit.planes.wallA, wallB: unit.planes.wallB, feature: unit.planes.feature, orient: unit.planes.orient, flagP: unit.planes.flagP, flagQ: unit.planes.flagQ, region: unit.planes.region, level: levelId,
  };
  const slots = validateSlotTableFile(await fetchJSON<unknown>(`${assetBase}/dungeon/slots.json`));
  const bankRef = slots.banks[0]!;
  const [atlas, indexImg, maskImg, paletteFile] = await Promise.all([
    tryFetchJSON<AtlasMeta>(`${assetBase}/${bankRef.atlas}`),
    decodePNGToRGBA(`${assetBase}/${bankRef.image}`),
    decodePNGToRGBA(`${assetBase}/${bankRef.image.replace('.png', '-mask.png')}`),
    tryFetchJSON<RampPaletteFile>(`${assetBase}/${bankRef.palette ?? 'palettes/mazedata.json'}`),
  ]);
  if (!atlas || !indexImg || !maskImg || !paletteFile) throw new Error(`wizardry6: missing indexed atlas/palette under ${assetBase} (npm run w6:atlas && npm run w6:slots)`);
  const palette = parseRampPalette(paletteFile);
  const bank = PieceBank.fromIndexedRGBA(indexImg.rgba, maskImg.rgba, indexImg.width, indexImg.height, atlas, palette);
  const level = new FlatGridLevel(levelFile, unit);
  const automapBank = await loadBank('/assets/blackcrypt/amiga', 'sprites/automap.json', 'sprites/automap.png');
  return new Wizardry6View({
    planes, slots, bank, palette, bindings: DEFAULT_BINDINGS, levelId, levelLabel: `Level ${String(levelId).padStart(2, '0')}`,
    startPose: { ...pose, level: levelId },
    level, automapBank, origin, links: w6?.links, triggers: new W6TriggerState(),
  });
}

/** the view window of the play screen (window A4-18502: cells (9, 4), 22 x 14): where the game presents the 3D view */
const VIEW = { x: 72, y: 32, w: 176, h: 112 };

export function createW6View(ctx: ViewContext): Promise<ViewSurface> {
  const poseOf = (v: W6View): Pose => ({ level: v.pose.level, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 });
  // the walker draws the 3D view on its own canvas; the shell's canvas shows the game's play screen (screen.ts) with the view in its window. Without the user's
  // WFONT / WPORT files, or on the roster / creation screens (not ported yet: w6-remake-screen), the walker's picture is shown as before.
  const doc = ctx.canvas.ownerDocument;
  const off = doc.createElement('canvas');
  const inner: ViewContext = { ...ctx, canvas: off };
  let sidestep = false, lastKey = '', frame: ImageData | null = null, live: W6Live | null = null, drawn = -1, toggle = 0, lastTick = 0;
  // the engine's text events through the game's printers (msg-layer.ts / msgwin.ts) on the live screen
  const layer = new W6MessageLayer();
  return createWalkerSurface(inner, poseOf(W6Engine.view(ctx.state() as W6State)), { poseOf, load: (level, pose) => loadW6WalkerView(ctx.assetBase, level, pose) }).then(surface => {
    const g = ctx.canvas.getContext('2d')!;
    const walkerRender = surface.render.bind(surface);
    surface.render = (view, fr) => {
      walkerRender(view, fr);
      const st = ctx.state() as W6State;
      if (st.mode === 'create' || !st.world.screenFiles) { lastKey = ''; live = null; g.drawImage(off, 0, 0); return; }
      const key = screenKey(st, sidestep);
      // the screen is rebuilt from the engine state on a change, but not under an open message box (the game is inside the box routine then)
      if (!layer.busy() && (key !== lastKey || !live)) {
        const pic = playScreenOf(st, sidestep, undefined, toggle);
        if (!pic) { g.drawImage(off, 0, 0); return; }
        lastKey = key; live = { screen: pic.screen, windows: pic.windows };
        layer.rebuilt(st, live);
      }
      layer.events(st, fr.events as readonly W6Event[], live);
      layer.tick(st, live, fr.dtMs);
      // the top strip's animation frame A4-11736 flips on the tenth tick (as the wait loops do; that the exploration loop does too is hyp)
      if (layer.ticker.tick === 0 && lastTick !== 0 && live && topInputs(st).eff.some(e => e > 0)) { toggle ^= 1; if (drawTop(st, live, toggle)) layer.version++; }
      lastTick = layer.ticker.tick;
      if (!live) { g.drawImage(off, 0, 0); return; }
      if (layer.version !== drawn || !frame) {
        drawn = layer.version;
        const idx = live.screen.indices();
        frame = g.createImageData(320, 200);
        for (let i = 0; i < 320 * 200; i++) { const c = SCREEN_PALETTE[idx[i]!]!; frame.data[4 * i] = c.r; frame.data[4 * i + 1] = c.g; frame.data[4 * i + 2] = c.b; frame.data[4 * i + 3] = 255; }
      }
      g.putImageData(frame, 0, 0);
      g.drawImage(off, VIEW.x, VIEW.y, VIEW.w, VIEW.h, VIEW.x, VIEW.y, VIEW.w, VIEW.h);
    };
    // the exploration loop's pointer regions (screen.ts EXPLORE_REGIONS) as the engine's commands; the options menu (region 4) has no engine command yet
    surface.pointer = e => {
      if (e.type !== 'down' || e.button !== 'left') return;
      const st = ctx.state() as W6State;
      if (layer.busy()) { layer.press(st, live); return; }   // a click ends a message page (LAB_0595); nothing else is taken meanwhile
      if (st.mode !== 'explore' || !st.world.screenFiles) return;
      switch (exploreRegionAt(e.x, e.y)) {
        case 0: ctx.command({ kind: 'move', dir: 'forward' }); break;
        case 1: ctx.command(sidestep ? { kind: 'move', dir: 'right' } : { kind: 'turn', by: 1 }); break;
        case 3: ctx.command(sidestep ? { kind: 'move', dir: 'left' } : { kind: 'turn', by: -1 }); break;
        case 2: sidestep = !sidestep; break;
        default: break;
      }
    };
    surface.pick = (x, y) => { const id = exploreRegionAt(x, y); return id < 0 ? null : { region: id }; };
    // the roster screen and creation need a mode-aware policy (typed names, menu cursors) the shell's static key map cannot give
    const prev = surface.key?.bind(surface);
    surface.key = e => {
      if (layer.busy()) {
        if (e.type === 'down' && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) layer.press(ctx.state() as W6State, live);
        return true;
      }
      const v = W6Engine.view(ctx.state() as W6State);
      if (v.mode !== 'create') return prev ? prev(e) : false;
      if (e.type === 'down') { const c = shellKeys.key(e.code, v, e.key); if (c) ctx.command(c); }
      return true;
    };
    const walkerDispose = surface.dispose.bind(surface);
    surface.dispose = () => { walkerDispose(); off.remove(); };
    // debug / audit access (as MM1's `__mm1Shell`): the live engine state and its view (view only; commands go through the shell)
    (globalThis as unknown as { __w6Shell?: unknown }).__w6Shell = { state: ctx.state, view: () => W6Engine.view(ctx.state() as W6State), command: ctx.command, screen: () => ({ sidestep, key: lastKey, box: layer.busy(), version: layer.version }),
      // debug: show message `id` through the box routine (view only; the engine is not told)
      showBox: (id: number, mode = 0) => layer.events(ctx.state() as W6State, [{ tick: 0, what: 'message', id, routine: 'box', mode }], live) };
    return surface;
  });
}

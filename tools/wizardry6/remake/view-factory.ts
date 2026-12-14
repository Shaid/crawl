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
import { W6CombatScene, VIEW_RECT, FRAME_MS } from './combat-view';

/** the spell pick's blink LAB_0AFA: once per two animation cycles of the wait loop (game-rules 19.1; the rate is hyp, as FRAME_MS) */
const BLINK_MS = 2 * FRAME_MS;
const BLINKING: ReadonlySet<string> = new Set(['realm', 'list', 'power']);

/** the walker's 3D view (RGBA) as screen palette indices, for the drawing BitMap (the walker draws with the same 16 colours, palettes/mazedata.json) */
function viewIndices(c: HTMLCanvasElement): Uint8Array | null {
  const g = c.getContext('2d');
  if (!g) return null;
  const R = VIEW_RECT, img = g.getImageData(R.x, R.y, R.w, R.h).data, out = new Uint8Array(R.w * R.h);
  const exact = new Map(SCREEN_PALETTE.map((c, i) => [(c.r << 16) | (c.g << 8) | c.b, i]));
  for (let i = 0; i < out.length; i++) {
    const r = img[4 * i]!, gg = img[4 * i + 1]!, b = img[4 * i + 2]!;
    let k = exact.get((r << 16) | (gg << 8) | b);
    if (k === undefined) { let best = 1e9; SCREEN_PALETTE.forEach((c, j) => { const d = (c.r - r) ** 2 + (c.g - gg) ** 2 + (c.b - b) ** 2; if (d < best) { best = d; k = j; } }); }
    out[i] = k!;
  }
  return out;
}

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
  // the blink in the spell pick's waits: frames counted since the menu's last input (display only, never sent to the engine)
  let blinkN = 0, blinkAcc = 0, blinkSig = '', blinkOn = false;
  // in a fight: the monsters in the view window (combat-view.ts), on a layer over the engine state; dropped when the fight ends
  let scene: W6CombatScene | null = null;
  // the engine's text events through the game's printers (msg-layer.ts / msgwin.ts) on the live screen
  const layer = new W6MessageLayer();
  return createWalkerSurface(inner, poseOf(W6Engine.view(ctx.state() as W6State)), { poseOf, load: (level, pose) => loadW6WalkerView(ctx.assetBase, level, pose) }).then(surface => {
    const g = ctx.canvas.getContext('2d')!;
    const walkerRender = surface.render.bind(surface);
    surface.render = (view, fr) => {
      walkerRender(view, fr);
      const st = ctx.state() as W6State;
      if (st.mode === 'create' || !st.world.screenFiles) { lastKey = ''; live = null; g.drawImage(off, 0, 0); return; }
      if (st.mode === 'combat' && st.world.screenFiles) { if (!scene) scene = new W6CombatScene(st, id => st.world.msg?.(id)); else scene.update(st); } else scene = null;
      const mi = st.mode === 'combat' ? st.fight?.menu : null;
      const sig = mi ? `${mi.rng0.join(',')}:${mi.inputs.length}` : '';
      if (sig !== blinkSig) { blinkSig = sig; blinkN = 0; blinkAcc = 0; }
      else if (blinkOn) { blinkAcc += fr.dtMs; if (blinkAcc >= BLINK_MS) { blinkAcc -= BLINK_MS; blinkN++; } }
      const blinks = blinkN ? ((blinkN - 1) % 2) + 1 : 0;   // the picture depends only on the parity of the frames
      const key = screenKey(st, sidestep) + (scene ? (scene.entryDone ? '|R' : '|E') : '') + `|b${blinks}`;
      // the screen is rebuilt from the engine state on a change, but not under an open message box (the game is inside the box routine then)
      if (!layer.busy() && (key !== lastKey || !live)) {
        const pic = playScreenOf(st, sidestep, undefined, toggle, scene ? scene.entryDone : true, blinks);
        if (!pic) { g.drawImage(off, 0, 0); return; }
        blinkOn = BLINKING.has(pic.menuWait?.prompt ?? '');
        lastKey = key; live = { screen: pic.screen, windows: pic.windows };
        layer.rebuilt(st, live);
        if (scene) { scene.target = live; scene.viewPixels = () => viewIndices(off); scene.draw(); layer.version++; }
      }
      layer.events(st, fr.events as readonly W6Event[], live);
      layer.tick(st, live, fr.dtMs);
      // the monsters' frames: the entry animation (LAB_0A89), then whole frames (LAB_0A87); not under a message box
      if (scene && !layer.busy() && scene.tick(fr.dtMs)) layer.version++;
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
      // in a fight the view window is the drawing BitMap's (the 3D view with the monsters, presented by the frames); else the walker's picture
      if (!scene) g.drawImage(off, VIEW.x, VIEW.y, VIEW.w, VIEW.h, VIEW.x, VIEW.y, VIEW.w, VIEW.h);
    };
    // the exploration loop's pointer regions (screen.ts EXPLORE_REGIONS) as the engine's commands; the options menu (region 4) has no engine command yet;
    // in a fight, the order menu's regions
    surface.pointer = e => {
      if (e.type !== 'down' || e.button !== 'left') return;
      const st = ctx.state() as W6State;
      if (layer.busy()) { layer.press(st, live); return; }   // a click ends a message page (LAB_0595); nothing else is taken meanwhile
      // in a fight the game's order menu takes the click (LAB_0B09 -> LAB_0083 -> LAB_029F: the region table it set, in cells); the engine tests the regions
      if (st.mode === 'combat' && scene?.entryDone && W6Engine.view(st).fight?.menu) { ctx.command({ kind: 'menuClick', x: Math.floor(e.x), y: Math.floor(e.y) }); return; }
      if (st.mode !== 'explore' || !st.world.screenFiles) return;
      switch (exploreRegionAt(e.x, e.y)) {
        case 0: ctx.command({ kind: 'move', dir: 'forward' }); break;
        case 1: ctx.command(sidestep ? { kind: 'move', dir: 'right' } : { kind: 'turn', by: 1 }); break;
        case 3: ctx.command(sidestep ? { kind: 'move', dir: 'left' } : { kind: 'turn', by: -1 }); break;
        case 2: sidestep = !sidestep; break;
        default: break;
      }
    };
    surface.pick = (x, y) => {
      const st = ctx.state() as W6State;
      if (st.mode === 'combat') {
        const regs = W6Engine.view(st).fight?.menu?.regions ?? [], cx = Math.floor(x / 8), cy = Math.floor(y / 8);
        const k = regs.findIndex(r => cx >= r[0] && cy >= r[1] && cx <= r[2] && cy <= r[3]);
        return k < 0 ? null : { region: k };
      }
      const id = exploreRegionAt(x, y); return id < 0 ? null : { region: id };
    };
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
    (globalThis as unknown as { __w6Shell?: unknown }).__w6Shell = { state: ctx.state, view: () => W6Engine.view(ctx.state() as W6State), command: ctx.command, screen: () => ({ sidestep, key: lastKey, box: layer.busy(), version: layer.version, combat: scene ? { entryDone: scene.entryDone, sounds: [...scene.sounds] } : null }),
      // debug: show message `id` through the box routine (view only; the engine is not told)
      showBox: (id: number, mode = 0) => layer.events(ctx.state() as W6State, [{ tick: 0, what: 'message', id, routine: 'box', mode }], live) };
    return surface;
  });
}

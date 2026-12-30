/**
 * Wizardry 6 with the shared exploring screen and character sheet (docs/remake-game-view-plan.md section 8, phase 5), optional and off by default (`?ui=enhanced`, F9, kept in the
 * title store), as Black Crypt has them (tools/blackcrypt/remake/enhanced-view.ts). The original surface runs unchanged on a canvas of its own, 320 x 200; while the switch is on
 * and the party explores, fights, stands at a chest, meets somebody, rests, gains a level, answers the options menu or reads a sheet, the shared screen is drawn from its live picture and the engine's state, 960 x 600 (the same shape, so the
 * shell's layout and pointer mapping need no change). Everything else (the disk list, a sheet's edit, the menus of a new game) stays the original's.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { SharedScreens } from '../../remake-ui/host';
import { drawScene } from '../../remake-ui/kit/canvas';
import { parseArt } from '../../remake-ui/kit/widgets';
import { wantsAssist, wantsEnhanced } from '../../remake-ui/kit/assist';
import { W6GameSource, w6Art, type W6Surface } from './game-view';
import type { W6Event, W6State } from './engine';

export const SHARED_W = 960, SHARED_H = 600;
export interface W6OriginalSurface extends ViewSurface { pointer: NonNullable<ViewSurface['pointer']>; key: NonNullable<ViewSurface['key']>; shared: W6Surface }

export async function createW6EnhancedView(ctx: ViewContext, original: (ctx: ViewContext) => Promise<W6OriginalSurface>): Promise<ViewSurface> {
  const W = ctx.canvas.width, H = ctx.canvas.height, doc = ctx.canvas.ownerDocument, off = doc.createElement('canvas');
  off.width = W; off.height = H;
  const orig = await original({ ...ctx, canvas: off }), g = ctx.canvas.getContext('2d')!, styleWas = ctx.canvas.style.imageRendering;
  const src = new W6GameSource({ state: () => ctx.state() as W6State, surface: orig.shared, assist: wantsAssist(ctx) }), screens = new SharedScreens(src);
  screens.assist = src.assist; screens.frameHeight = SHARED_H; screens.toolRow = true;
  const artSwitch = orig.shared.art, w7Switch = orig.shared.w7;
  screens.switches = () => [
    ...(artSwitch ? [{ id: 'art', label: artSwitch.on() ? 'SNES art' : 'Amiga art', tip: artSwitch.on() ? 'Walls and monsters as the SNES version draws them. Press for the Amiga pictures (F8).' : 'Walls and monsters as the Amiga version draws them. Press for the SNES pictures (F8).', on: artSwitch.on() }] : []),
    ...(w7Switch ? [{ id: 'w7', label: w7Switch.on() ? 'Wiz 7 walls' : 'Own walls', tip: w7Switch.on() ? 'Stone, trees and water as Wizardry 7 draws them. Press to turn off (F7).' : 'Press for Wizardry 7’s stone, trees and water (F7).', on: w7Switch.on() }] : []),
  ];
  let on = wantsEnhanced(ctx), up = false;
  const art = new Map<string, HTMLCanvasElement | null>();
  const image = (name: string): CanvasImageSource | null => {
    if (name === 'original') return off;
    let c = art.get(name);
    if (c === undefined) {
      const a = parseArt(name), p = a ? w6Art((ctx.state() as W6State).world.screenFiles, a.atlas, a.frame) : null; c = null;
      if (p) { c = doc.createElement('canvas'); c.width = p.width; c.height = p.height; const cg = c.getContext('2d')!, im = cg.createImageData(p.width, p.height); im.data.set(p.data); cg.putImageData(im, 0, 0); }
      art.set(name, c);
    }
    return c;
  };
  const size = (w: number, h: number) => { if (ctx.canvas.width !== w) ctx.canvas.width = w; if (ctx.canvas.height !== h) ctx.canvas.height = h; };
  const toggle = () => { on = !on; ctx.store?.set('enhanced', on ? 'on' : 'off'); screens.reset(); ctx.setStatus(on ? 'shared screens (F9: original)' : 'original screens (F9: shared)'); };
  if (new URLSearchParams(globalThis.location?.search ?? '').get('debug') === '1') (globalThis as unknown as { __w6Enhanced: unknown }).__w6Enhanced = { screens, src, up: () => up };
  return {
    render(v, f) {
      orig.render(v, f);
      src.note(f.events as readonly W6Event[]);
      src.resume();
      screens.textScale = ctx.textScale?.() ?? 1;
      const scene = on ? screens.compose() : null;
      if (up !== !!scene) { up = !!scene; ctx.canvas.style.imageRendering = up ? 'auto' : styleWas; }
      if (scene) { size(SHARED_W, SHARED_H); drawScene(g, scene, image); return; }
      size(W, H);
      g.globalCompositeOperation = 'copy'; g.drawImage(off, 0, 0); g.globalCompositeOperation = 'source-over';
    },
    pointer(e) {
      if (!up) { src.cancel(); orig.pointer(e); return; }
      const out = screens.pointer(e, performance.now());
      if (out.original) toggle();
      if (out.switched === 'art') artSwitch?.set(!artSwitch.on());
      if (out.switched === 'w7') w7Switch?.set(!w7Switch.on());
      if (out.assist !== undefined) { screens.assist = src.assist = out.assist; ctx.store?.set('assist', out.assist ? 'on' : 'off'); }
    },
    key(e) {
      if (e.code === 'F9') { if (e.type === 'down' && !e.repeat) toggle(); return true; }
      if (e.type === 'down') src.cancel();
      // Esc is the way back on a shared screen; every other key is the game's
      if (up && e.code === 'Escape' && screens.screen() === 'sheet') { if (e.type === 'down' && !e.repeat) screens.close(); return true; }
      return orig.key(e);
    },
    pick(x, y) { return up ? screens.core.topRegion(x, y)?.id ?? null : orig.pick?.(x, y) ?? null; },
    dispose() { orig.dispose(); ctx.canvas.style.imageRendering = styleWas; off.remove(); },
  };
}

/**
 * Black Crypt with the shared exploring screen, inventory and map (docs/remake-game-view-plan.md phases 1c, 1d and 4), optional and off by default (`?ui=enhanced`, F9, kept in the
 * title store).
 * The original surface runs unchanged on a canvas of its own; this one copies its picture to the shell's canvas pixel for pixel, except while the switch is on and the game
 * is on its adventure screen (mode 1), its inventory screen (mode 2) or its overview map: then the shared screen is drawn, 960 x 630, the same shape as the 320 x 210 picture,
 * so the shell's layout and pointer mapping need no change. Everything else (questions, the spell book, menus, TELEPORT's pick, the ending) stays the original's.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import type { BcView } from './engine';
import type { BcGameSource } from './game-view';
import { SharedScreens } from '../../remake-ui/host';
import { drawScene } from '../../remake-ui/kit/canvas';
import { parseArt } from '../../remake-ui/kit/widgets';
import { wantsEnhanced } from '../../remake-ui/kit/assist';
import { INV_H, INV_W } from '../../remake-ui/screens/inventory';
import { VIEWPORT } from './ui';
import { BANNER_Y } from './messages';

export interface BcOriginalSurface extends ViewSurface {
  pointer: NonNullable<ViewSurface['pointer']>; key: NonNullable<ViewSurface['key']>;
  /** the common game view; null without the panel art (the shared screens then stay off) */
  game: BcGameSource | null;
  art(atlas: string, frame: string): CanvasImageSource | null;
  /** the pointer left the original picture: the item on the cursor is not drawn there */
  pointerAway(): void;
  ownsKey(code: string): boolean;
}

export async function createBcEnhancedView(ctx: ViewContext, original: (ctx: ViewContext) => Promise<BcOriginalSurface>): Promise<ViewSurface> {
  const W = ctx.canvas.width, H = ctx.canvas.height, off = ctx.canvas.ownerDocument.createElement('canvas');
  off.width = W; off.height = H;
  const orig = await original({ ...ctx, canvas: off }), game = orig.game, screens = game ? new SharedScreens(game) : null, g = ctx.canvas.getContext('2d')!, styleWas = ctx.canvas.style.imageRendering;
  let on = wantsEnhanced(ctx), up = false;
  if (game && screens) { screens.assist = game.assist; screens.message = { src: 'original', x: 0, y: BANNER_Y, w: VIEWPORT.w + 112, h: 8 }; }
  const status = () => { if (on && !game?.ready) ctx.setStatus('shared screens: the panel art or the input regions are not generated (npm run build-assets, scripts/extract_adventure_ui.py): the original screens stay'); };
  status();
  const size = (w: number, h: number) => { if (ctx.canvas.width !== w) ctx.canvas.width = w; if (ctx.canvas.height !== h) ctx.canvas.height = h; };
  const setUp = (v: boolean) => { if (v === up) return; up = v; if (v) orig.pointerAway(); ctx.canvas.style.imageRendering = v ? 'auto' : styleWas; };
  const toggle = () => { on = !on; ctx.store?.set('enhanced', on ? 'on' : 'off'); screens?.reset(); ctx.setStatus(on ? 'enhanced screens (F9: original)' : 'original screens (F9: enhanced)'); status(); };
  if (new URLSearchParams(globalThis.location?.search ?? '').get('debug') === '1') (globalThis as unknown as { __bcEnhanced: unknown }).__bcEnhanced = { screens, game, on: () => on, up: () => up };
  return {
    render(v, f) {
      orig.render(v, f);
      if (game?.assist) game.during(v as BcView, () => game.record());
      const now = performance.now();
      const scene = on && game?.ready && screens ? game.during(v as BcView, () => { screens.textScale = ctx.textScale?.() ?? 1; screens.resume(now); return screens.compose(); }) : null;
      setUp(!!scene);
      if (scene) {
        size(INV_W, INV_H);
        drawScene(g, scene, src => { if (src === 'original') return off; const a = parseArt(src); return a ? orig.art(a.atlas, a.frame) : null; });
        // the item in hand is the pointer, as in the original
        const cur = (v as BcView).cursor && screens!.screen() !== 'map' && screens!.core.hover ? 'none' : ''; if (ctx.canvas.style.cursor !== cur) ctx.canvas.style.cursor = cur;
        return;
      }
      size(W, H);
      g.globalCompositeOperation = 'copy'; g.drawImage(off, 0, 0); g.globalCompositeOperation = 'source-over';
      if (ctx.canvas.style.cursor !== off.style.cursor) ctx.canvas.style.cursor = off.style.cursor;
    },
    pointer(e) {
      if (!up || !screens || !game) { orig.pointer(e); return; }
      const out = screens.pointer(e, performance.now());
      if (out.original) toggle();
      if (out.assist !== undefined) { screens.assist = game.assist = out.assist; ctx.store?.set('assist', out.assist ? 'on' : 'off'); }
    },
    key(e) {
      // F9 is the switch, unless the player gave it to the game (the configuration menu); a full screen of the title (menus, creation) keeps every key
      if (game && e.code === 'F9' && !orig.ownsKey('F9') && !game.wait()?.id.match(/^(front|game-menu|ending)$/)) { if (e.type === 'down' && !e.repeat) toggle(); return true; }
      // the map is closed by a press in the original, which reads no key there; on the shared map Esc and F5 press it for the player
      if (up && screens?.screen() === 'map' && (e.code === 'Escape' || e.code === 'F5')) { if (e.type === 'down' && !e.repeat) screens.close(); return true; }
      if (up && e.type === 'down') screens?.plan.cancel();
      return orig.key(e);
    },
    pick(x, y) { return up ? screens?.core.topRegion(x, y)?.id ?? null : orig.pick?.(x, y) ?? null; },
    dispose() { orig.dispose(); ctx.canvas.style.imageRendering = styleWas; ctx.canvas.style.cursor = ''; },
  };
}

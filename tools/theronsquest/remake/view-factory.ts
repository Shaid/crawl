/** The shell picture: the composed view, the six arrows, and the choice of dungeon. */
import type { ViewContext, ViewSurface } from '../../remake/registry.ts';
import type { View } from './engine.ts';
import { layout, PICK, VIEW_AT, type Rect } from './layout.ts';

/** Our own words for the thing types a hand can hold. */
const NAMES: Record<number, string> = { 5: 'a weapon', 6: 'armour', 7: 'a scroll', 8: 'a potion', 9: 'a chest', 10: 'an item' };

export function createTheronView(ctx: ViewContext): ViewSurface {
  const c = ctx.canvas.getContext('2d')!;
  const window_ = document.createElement('canvas');
  window_.width = VIEW_AT.width;
  window_.height = VIEW_AT.height;
  let last = '';
  const scale = () => ctx.canvas.width / 320;
  const box = (r: Rect, label: string) => {
    const k = scale();
    c.fillStyle = '#333';
    c.fillRect(r.x * k, r.y * k, r.width * k, r.height * k);
    c.fillStyle = '#ddd';
    c.font = `${8 * k}px monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, (r.x + r.width / 2) * k, (r.y + r.height / 2) * k);
  };
  return {
    render(value) {
      const view = value as View;
      const key = view.mode === 'choose' ? 'choose' : view.key;
      if (key === last) return;
      last = key;
      const k = scale();
      c.fillStyle = '#000';
      c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      if (view.mode === 'choose') {
        box({ x: 40, y: 8, width: 240, height: 18 }, 'Choose a dungeon (keys 1 to 7)');
        PICK.forEach((r, i) => box(r, `Dungeon ${i + 1}`));
        ctx.setStatus('');
        return;
      }
      const small = window_.getContext('2d')!;
      const image = small.createImageData(VIEW_AT.width, VIEW_AT.height);
      view.pixels.forEach((n, i) => image.data.set([...view.colours[n]!, 255], i * 4));
      small.putImageData(image, 0, 0);
      c.imageSmoothingEnabled = false;
      c.drawImage(window_, VIEW_AT.x * k, VIEW_AT.y * k, VIEW_AT.width * k, VIEW_AT.height * k);
      for (const b of layout()) box(b.rect, b.label);
      if (view.held !== null) box({ x: 236, y: 146, width: 80, height: 23 }, NAMES[view.held] ?? 'thing');
      ctx.setStatus(view.hiddenWriting ? 'There is writing on the wall (not shown).' : '');
    },
    pointer(e) {
      if (e.type !== 'down' || e.button !== 'left') return;
      ctx.command({ kind: 'press', x: Math.floor(e.x / scale()), y: Math.floor(e.y / scale()) });
    },
    dispose() {
      /* nothing added to the page */
    },
  };
}

/** The shell picture: the first-person view at 1.5 times, centred on the 320 x 200 canvas. A click uses the wall ahead. */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import type { EotbView } from './engine';
import { drawView, parseWallSet, type WallSet, type WallSetJson } from './draw';

export async function createEotbView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const sets = new Map<string, WallSet | null>();
  const small = document.createElement('canvas');
  const load = (name: string) => {
    sets.set(name, null);
    fetch(`${ctx.assetBase}/wallsets/${name.toLowerCase()}.json`)
      .then(r => (r.ok ? r.json() as Promise<WallSetJson> : Promise.reject(new Error(`${r.status}`))))
      .then(j => { sets.set(name, parseWallSet(j)); last = ''; })
      .catch(e => ctx.setStatus(`wall set ${name}: ${e}`));
  };
  let last = '';
  return {
    render(view) {
      const v = view as EotbView;
      const set = sets.get(v.wallSet);
      if (set === undefined) load(v.wallSet);
      if (!set) return;
      const key = `${v.level} ${v.x} ${v.y} ${v.facing} ${v.doorAhead} ${v.walls.join('')} ${v.vmp.join('')}`;
      if (key === last) return;
      last = key;
      const p = drawView(v, set);
      small.width = p.width; small.height = p.height;
      const img = small.getContext('2d')!.createImageData(p.width, p.height);
      img.data.set(p.data);
      small.getContext('2d')!.putImageData(img, 0, 0);
      c.fillStyle = '#000';
      c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      c.imageSmoothingEnabled = false;
      c.drawImage(small, 28, 10, 264, 180);
    },
    pointer(e) {
      if (e.type === 'down' && e.x >= 28 && e.x < 292 && e.y >= 10 && e.y < 190) ctx.command({ kind: 'click' });
    },
    dispose() { /* nothing added to the page */ },
  };
}

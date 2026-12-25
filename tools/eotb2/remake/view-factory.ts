/**
 * The shell picture: the game's play screen page, the view (`tools/eotb/renderer.ts`, whose wall layer is checked
 * against START.EXE) with doors and decorations from `scene.ts` and the compass, and what the remake has not got,
 * said in words: the party and the rest.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { blit, parseWallSet, pointerShape, shrinkPicture, type WallSet, type WallSetJson } from '../../eotb/remake/draw';
import { renderView } from '../../eotb/renderer.ts';
import type { Facing } from '../../eotb/view-model.ts';
import { BAG, type Eotb2View } from './engine';
import { parseGfx, type GfxJson } from './shell-entry';

export async function createEotb2View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const get = async <T>(p: string) => {
    const r = await fetch(`${ctx.assetBase}/${p}`);
    if (!r.ok) throw new Error(`${p}: ${r.status}; run \`npm run eotb2:extract\``);
    return r.json() as Promise<T>;
  };
  const page = Uint8Array.from(atob((await get<{ playfield: string }>('screen.json')).playfield), x => x.charCodeAt(0));
  const gfx = parseGfx(await get<GfxJson>('gfx.json'));
  const sets = new Map<string, WallSet | null>();
  let last = '';
  const load = (name: string) => {
    sets.set(name, null);
    get<WallSetJson>(`wallsets/${encodeURIComponent(name)}.json`).then(j => { sets.set(name, parseWallSet(j)); last = ''; }).catch(e => ctx.setStatus(String(e)));
  };
  const small = document.createElement('canvas');
  const rgba = (set: WallSet, px: Uint8Array, w: number, h: number) => {
    const out = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let i = 0; i < w * h; i++) out.data.set([...(set.palette[px[i]!] ?? [0, 0, 0]), 255], i * 4);
    return out;
  };
  const paint = (image: { width: number; height: number; data: Uint8ClampedArray }, k: number) => {
    const { width: w, height: h } = image;
    small.width = w; small.height = h;
    const s = small.getContext('2d')!, img = s.createImageData(w, h);
    img.data.set(image.data);
    s.putImageData(img, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(small, 0, 0, w * k, h * k);
  };
  // the game's pointer in place of the browser's, where a mouse has been seen over the picture
  let mouse: { x: number; y: number } | null = null;
  return {
    render(view) {
      const v = view as Eotb2View;
      const set = sets.get(v.wallSet);
      if (set === undefined) load(v.wallSet);
      if (!set) return;
      const key = JSON.stringify([v.level, v.x, v.y, v.facing, v.ops, v.compass, v.log, v.held, v.bag, mouse, v.walls.join('')]);
      if (key === last) return;
      last = key;
      const k = ctx.canvas.width / 320;
      const screen = rgba(set, page, 320, 200);
      for (const c of v.compass) {
        const s = v.shapes.get(c.ptr);
        if (s) blit(screen, set, gfx.pages[s.page], { x: s.x * 8, y: s.y, w: s.w * 8, h: s.h }, c.x, c.y, { x: 0, y: 0, w: 320, h: 200 });
      }
      paint(screen, k);
      const maze = { width: 32, height: 32, cells: Array.from({ length: 1024 }, (_, i) => v.walls.subarray(4 * i, 4 * i + 4)) };
      const s = renderView(maze, v.x, v.y, v.facing as Facing, set.vcn, set.vmp, v.vmp, undefined, { door: w => !!v.doors[w] });
      const scene = rgba(set, s.data, s.width, s.height);
      let clip = { x: 0, y: 0, w: 176, h: 120 };
      for (const op of v.ops) {
        if (op.op === 'clip') { clip = { x: op.x * 8, y: op.y, w: Math.max(0, op.w * 8), h: Math.max(0, op.h) }; continue; }
        const shape = v.shapes.get(op.ptr);
        if (!shape) continue;
        const src = { x: shape.x * 8, y: shape.y, w: shape.w * 8, h: shape.h }, sheet = gfx.pages[shape.page];
        const small = op.scale && sheet ? shrinkPicture(sheet, src, op.scale) : null;
        blit(scene, set, small?.page ?? sheet, small?.src ?? src, op.x, op.y, clip, op.mirror);
      }
      paint(scene, k);
      const text = (t: string, x: number, y: number, colour = '#fff', size = 6) => {
        c.font = `${size * k}px monospace`;
        c.textBaseline = 'top';
        c.fillStyle = colour;
        c.fillText(t, x * k, y * k);
      };
      const box = (x: number, y: number, w: number, h: number, colour: string) => { c.fillStyle = colour; c.fillRect(x * k, y * k, w * k, h * k); };
      for (let i = 0; i < 4; i++) {
        const x = 184 + 68 * (i % 2), y = 6 + 52 * (i >> 1);
        box(x, y, 60, 44, '#222');
        text(`STAND-IN ${i + 1}`, x + 4, y + 8);
        text('no character', x + 4, y + 20, '#aaa', 5);
      }
      box(BAG.x, BAG.y, BAG.w, BAG.h, '#222');
      text(`STAND-IN BAG: ${v.bag}`, BAG.x + 4, BAG.y + 4);
      box(0, 177, 320, 23, '#000');
      const lines = [...v.log, 'No monsters, camp or party yet.'].slice(-3);
      lines.forEach((t, i) => text(t, 4, 178 + 7 * i, i === lines.length - 1 ? '#aaa' : '#fff', 6));
      const p = mouse && pointerShape(set, gfx as unknown as Parameters<typeof pointerShape>[1], v.held);
      if (p && mouse) {
        small.width = small.height = 16;
        const s = small.getContext('2d')!, img = s.createImageData(16, 16);
        img.data.set(p.data);
        s.putImageData(img, 0, 0);
        c.drawImage(small, (mouse.x - p.hot) * k, (mouse.y - p.hot) * k, 16 * k, 16 * k);
      }
    },
    pointer(e) {
      const k = ctx.canvas.width / 320;
      if (!e.touch && e.x >= 0) {
        mouse = { x: Math.floor(e.x / k), y: Math.floor(e.y / k) };
        ctx.canvas.style.cursor = 'none';
      } else if (e.touch) mouse = null;
      if (e.type !== 'down') return;
      ctx.command({ kind: 'press', x: Math.floor(e.x / k), y: Math.floor(e.y / k) });
    },
    dispose() { ctx.canvas.style.cursor = ''; },
  };
}

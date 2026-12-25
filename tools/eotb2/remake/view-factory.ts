/**
 * The shell picture: the game's play screen page, the view (`tools/eotb/renderer.ts`, whose wall layer is checked
 * against START.EXE) and what this round has not got, said in words: door pictures, the party, the rest.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { parseWallSet, type WallSet, type WallSetJson } from '../../eotb/remake/draw';
import { renderView } from '../../eotb/renderer.ts';
import type { Facing } from '../../eotb/view-model.ts';
import type { Eotb2View } from './engine';

export async function createEotb2View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const get = async <T>(p: string) => {
    const r = await fetch(`${ctx.assetBase}/${p}`);
    if (!r.ok) throw new Error(`${p}: ${r.status}; run \`npm run eotb2:extract\``);
    return r.json() as Promise<T>;
  };
  const page = Uint8Array.from(atob((await get<{ playfield: string }>('screen.json')).playfield), x => x.charCodeAt(0));
  const sets = new Map<string, WallSet | null>();
  let last = '';
  const load = (name: string) => {
    sets.set(name, null);
    get<WallSetJson>(`wallsets/${encodeURIComponent(name)}.json`).then(j => { sets.set(name, parseWallSet(j)); last = ''; }).catch(e => ctx.setStatus(String(e)));
  };
  const small = document.createElement('canvas');
  const paint = (set: WallSet, px: Uint8Array, w: number, h: number, k: number) => {
    small.width = w; small.height = h;
    const s = small.getContext('2d')!, img = s.createImageData(w, h);
    for (let i = 0; i < w * h; i++) img.data.set([...(set.palette[px[i]!] ?? [0, 0, 0]), 255], i * 4);
    s.putImageData(img, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(small, 0, 0, w * k, h * k);
  };
  return {
    render(view) {
      const v = view as Eotb2View;
      const set = sets.get(v.wallSet);
      if (set === undefined) load(v.wallSet);
      if (!set) return;
      const key = JSON.stringify([v.level, v.x, v.y, v.facing, v.doorAhead, v.log, v.walls.join('')]);
      if (key === last) return;
      last = key;
      const k = ctx.canvas.width / 320;
      paint(set, page, 320, 200, k);
      const maze = { width: 32, height: 32, cells: Array.from({ length: 1024 }, (_, i) => v.walls.subarray(4 * i, 4 * i + 4)) };
      const s = renderView(maze, v.x, v.y, v.facing as Facing, set.vcn, set.vmp, v.vmp, undefined, { door: w => !!v.doors[w] });
      paint(set, s.data, s.width, s.height, k);
      const text = (t: string, x: number, y: number, colour = '#fff', size = 6) => {
        c.font = `${size * k}px monospace`;
        c.textBaseline = 'top';
        c.fillStyle = colour;
        c.fillText(t, x * k, y * k);
      };
      const box = (x: number, y: number, w: number, h: number, colour: string) => { c.fillStyle = colour; c.fillRect(x * k, y * k, w * k, h * k); };
      if (v.doorAhead === 'closed' || v.doorAhead === 'moving') {
        const h = v.doorAhead === 'closed' ? 66 : 33;
        box(56, 28, 64, h, 'rgba(40,24,8,0.92)');
        text(`DOOR ${v.doorAhead.toUpperCase()}`, 62, 32);
        text('(picture not drawn)', 58, 42, '#ccc', 5);
      }
      for (let i = 0; i < 4; i++) {
        const x = 184 + 68 * (i % 2), y = 6 + 52 * (i >> 1);
        box(x, y, 60, 44, '#222');
        text(`STAND-IN ${i + 1}`, x + 4, y + 8);
        text('no character', x + 4, y + 20, '#aaa', 5);
      }
      // the page's compass is a still picture: the program's compass drawing is not ported, so it is covered
      box(76, 134, 108, 38, '#222');
      text(`FACING ${['NORTH', 'EAST', 'SOUTH', 'WEST'][v.facing]}`, 104, 144);
      text('(compass not drawn)', 100, 156, '#aaa', 5);
      box(0, 177, 320, 23, '#000');
      const lines = [...v.log, 'Walking only: no scripts, monsters, items or camp; no decorations.'].slice(-3);
      lines.forEach((t, i) => text(t, 4, 178 + 7 * i, i === lines.length - 1 ? '#aaa' : '#fff', 6));
    },
    pointer(e) {
      if (e.type !== 'down') return;
      const k = ctx.canvas.width / 320;
      ctx.command({ kind: 'press', x: Math.floor(e.x / k), y: Math.floor(e.y / k) });
    },
    dispose() { /* nothing kept outside the canvas */ },
  };
}

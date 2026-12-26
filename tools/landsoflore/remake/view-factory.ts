/**
 * The shell picture of the first round: the walls of the 176 x 120 view (`../renderer.ts`, the walker's compositor, on
 * the running level's own blocks) and a line saying what is missing. No frame, doors, decorations or monsters yet.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { renderView, VIEWPORT_H, VIEWPORT_W } from '../renderer.ts';
import type { VcnData } from '../decode-vcn.ts';
import type { VmpData, VmpTileRef } from '../decode-vmp.ts';
import type { MazeData } from '../decode-maze.ts';
import type { Facing } from '../view-model.ts';
import type { LolView } from './engine';

interface SetJson {
  numTiles: number; palette: [number, number, number][]; tiles: string[];
  vmp: { backdrop: [number, number, number][][]; wallTiles: [number, number, number][][] };
}
const ref = ([tileIndex, mirrorX, zMask]: [number, number, number]) => ({ tileIndex, mirrorX: !!mirrorX, zMask: !!zMask }) as VmpTileRef;
const AT = { x: 72, y: 24 };

export async function createLolView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const sets = new Map<string, { vcn: VcnData; vmp: VmpData } | null>();
  const small = document.createElement('canvas');
  small.width = VIEWPORT_W; small.height = VIEWPORT_H;
  const s = small.getContext('2d')!;
  let last = '';
  const load = async (name: string) => {
    sets.set(name, null);
    const r = await fetch(`${ctx.assetBase}/wallsets/${name}.json`);
    if (!r.ok) { ctx.setStatus(`wall set ${name}: ${r.status}; run \`npm run lol:extract\``); return; }
    const j = await r.json() as SetJson;
    sets.set(name, {
      vcn: { numTiles: j.numTiles, palette: j.palette, tiles: j.tiles.map(t => Uint8Array.from(atob(t), x => x.charCodeAt(0))) },
      vmp: { backdrop: j.vmp.backdrop.map(col => col.map(ref)), wallTiles: j.vmp.wallTiles.map(run => run.map(ref)) },
    });
    last = '';
  };
  return {
    render(view) {
      const v = view as LolView;
      const set = sets.get(v.wallSet);
      if (set === undefined) void load(v.wallSet).catch(e => ctx.setStatus(String(e)));
      if (!set) return;
      const key = `${v.level} ${v.block} ${v.facing} ${v.walls.join('')}`;
      if (key === last) return;
      last = key;
      const maze: MazeData = { width: 32, height: 32, cells: Array.from({ length: 1024 }, (_, i) => v.walls.subarray(4 * i, 4 * i + 4)) } as MazeData;
      // each wall number's picture, as the level's wall table gives it (0: nothing drawn)
      const lookup = new Map(Array.from(v.vmp, (p, i) => [i, p] as const));
      const surface = renderView(maze, v.x, v.y, v.facing as Facing, set.vcn, set.vmp, lookup);
      const img = s.createImageData(VIEWPORT_W, VIEWPORT_H);
      for (let i = 0; i < VIEWPORT_W * VIEWPORT_H; i++) img.data.set([...(set.vcn.palette[surface.data[i]!] ?? [0, 0, 0]), 255], 4 * i);
      s.putImageData(img, 0, 0);
      const k = ctx.canvas.width / 320;
      c.imageSmoothingEnabled = false;
      c.fillStyle = '#000';
      c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      c.drawImage(small, AT.x * k, AT.y * k, VIEWPORT_W * k, VIEWPORT_H * k);
      c.fillStyle = '#ccc';
      c.textBaseline = 'top';
      c.textAlign = 'center';
      c.font = `${7 * k}px monospace`;
      c.fillText(`LEVEL ${v.level}   ${['NORTH', 'EAST', 'SOUTH', 'WEST'][v.facing]}`, 160 * k, 8 * k);
      c.font = `${6 * k}px monospace`;
      c.fillText('Walls only so far: no doors, things or people drawn.', 160 * k, 160 * k);
    },
    pointer(e) {
      const k = ctx.canvas.width / 320, x = e.x / k - AT.x, y = e.y / k - AT.y;
      if (e.type === 'down' && x >= 0 && y >= 0 && x < VIEWPORT_W && y < VIEWPORT_H) ctx.command({ kind: 'click' });
    },
    dispose() {},
  };
}

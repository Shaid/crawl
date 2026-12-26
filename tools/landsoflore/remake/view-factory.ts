/**
 * The shell picture: the 176 x 120 view where the program puts it (columns 14 to 35 of its 320 x 200 screen), painted
 * from the engine's own draw list (`../view-draw.ts`): the backdrop's tiles, the walls' tiles over them, then the
 * decorations and door leaves in the program's order with their clip windows, mirrored and scaled as asked. The
 * painting itself is ours (nearest pixel, no distance shading); the program's frame and panels are not drawn yet.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import type { LolView } from './engine';
import type { Decos, SetJson } from './level-data';

const AT = { x: 112, y: 0 }, W = 176, H = 120;

export interface Paint { palette: [number, number, number][]; tiles: Uint8Array[] }
export const paintSet = (j: SetJson): Paint => ({ palette: j.palette, tiles: j.tiles.map(t => Uint8Array.from(atob(t), x => x.charCodeAt(0))) });

/** the view as palette indices */
export function composeView(v: LolView, set: Paint, decos: Decos): Uint8Array {
  const out = new Uint8Array(W * H);
  for (const [from, opaque] of [[330, true], [0, false]] as const) {
    for (let i = 0; i < 330; i++) {
      const word = v.tiles[from + i]!;
      if (!opaque && !word) continue;
      const tile = set.tiles[word & 0x3fff];
      if (!tile) continue;
      const tx = (i % 22) * 8, ty = Math.floor(i / 22) * 8;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const p = tile[8 * y + (word & 0x4000 ? 7 - x : x)]!;
        if (p || opaque) out[(ty + y) * W + tx + x] = p;
      }
    }
  }
  let box = { x0: 0, y0: 0, x1: W, y1: H };
  const s16 = (n: number) => (n << 16) >> 16;
  for (const o of v.ops) {
    if (o.op === 'clip') {
      const x0 = (s16(o.x) - 14) * 8, y0 = s16(o.y);
      box = { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(W, x0 + s16(o.w) * 8), y1: Math.min(H, y0 + s16(o.h)) };
      continue;
    }
    if (o.op !== 'shape') continue;
    const d = o.d, ref = v.shapes[d.ptr - 1], shape = ref && decos.shps[ref.file]?.[ref.index];
    if (!shape) continue;
    const w = (shape.width * d.sw) >> 8, h = (shape.height * d.sh) >> 8, left = d.x - AT.x, top = d.y - AT.y;
    for (let y = Math.max(0, box.y0 - top); y < h && top + y < box.y1; y++) {
      for (let x = Math.max(0, box.x0 - left); x < w && left + x < box.x1; x++) {
        const sx = Math.floor((x * 256) / d.sw), sy = Math.floor((y * 256) / d.sh);
        const p = shape.pixels[sy * shape.width + (d.flags & 1 ? shape.width - 1 - sx : sx)];
        if (p) out[(top + y) * W + left + x] = p;
      }
    }
  }
  return out;
}

export async function createLolView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const get = async <T>(p: string) => { const r = await fetch(`${ctx.assetBase}/${p}`); if (!r.ok) throw new Error(`${p}: ${r.status}; run \`npm run lol:extract\``); return await r.json() as T; };
  const { parseDecos } = await import('./level-data');
  const decos = parseDecos(await get('deco.json'));
  const sets = new Map<string, Paint | null>();
  const small = document.createElement('canvas');
  small.width = W; small.height = H;
  const s = small.getContext('2d')!;
  return {
    render(view) {
      const v = view as LolView;
      const set = sets.get(v.wallSet);
      if (set === undefined) {
        sets.set(v.wallSet, null);
        void get<SetJson>(`wallsets/${v.wallSet}.json`).then(j => sets.set(v.wallSet, paintSet(j)), e => ctx.setStatus(String(e)));
      }
      if (!set) return;
      const pixels = composeView(v, set, decos);
      const img = s.createImageData(W, H);
      for (let i = 0; i < W * H; i++) img.data.set([...(set.palette[pixels[i]!] ?? [0, 0, 0]), 255], 4 * i);
      s.putImageData(img, 0, 0);
      const k = ctx.canvas.width / 320;
      c.imageSmoothingEnabled = false;
      c.fillStyle = '#000';
      c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      c.drawImage(small, AT.x * k, AT.y * k, W * k, H * k);
      c.fillStyle = '#ccc';
      c.textBaseline = 'top';
      c.textAlign = 'center';
      c.font = `${7 * k}px monospace`;
      c.fillText(`LEVEL ${v.level}`, 56 * k, 40 * k);
      c.fillText(['NORTH', 'EAST', 'SOUTH', 'WEST'][v.facing]!, 56 * k, 56 * k);
      c.font = `${6 * k}px monospace`;
      c.fillText('No party, items or people yet.', 200 * k, 150 * k);
    },
    pointer(e) {
      const k = ctx.canvas.width / 320, x = Math.floor(e.x / k), y = Math.floor(e.y / k);
      if (e.type === 'down' && x >= AT.x && y >= AT.y && x < AT.x + W && y < AT.y + H) ctx.command({ kind: 'click', at: { x, y } });
    },
    dispose() {},
  };
}

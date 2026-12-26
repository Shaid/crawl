/**
 * The shell picture: the 176 x 120 view where the program puts it (columns 14 to 35 of its 320 x 200 screen), painted
 * from the engine's own draw list (`../view-draw.ts`) by the ports of the program's tile blitter, shape drawer and
 * shade tables (`../blit.ts`). The program's frame and panels are not drawn yet.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { blitTiles, drawShape, SCREEN_H, SCREEN_W, shadeTables, type Window } from '../blit';
import { BUTTON, drawText, textWidth, type Font } from '../text';
import type { LolView } from './engine';
import type { Wsa } from '../wsa';
import type { Decos, SetJson } from './level-data';

const AT = { x: 112, y: 0 }, W = 176, H = 120;

export interface Paint { palette: [number, number, number][]; tiles: Uint8Array[]; /** by colour and weight */ shades: Map<string, Uint8Array[]> }
export const paintSet = (j: SetJson): Paint => ({ palette: j.palette, tiles: j.tiles.map(t => Uint8Array.from(atob(t), x => x.charCodeAt(0))), shades: new Map() });

function shadesOf(set: Paint, [colour, weight]: [number, number]): Uint8Array[] {
  const key = `${colour},${weight}`;
  let t = set.shades.get(key);
  if (!t) set.shades.set(key, t = shadeTables(set.palette.flatMap(c => c.map(v => v >> 2)), colour, weight));
  return t;
}

/** the view as palette indices */
export function composeView(v: LolView, set: Paint, decos: Decos): Uint8Array {
  const screen = new Uint8Array(SCREEN_W * SCREEN_H);
  blitTiles(screen, v.tiles, set.tiles);
  let win: Window = { x: AT.x / 8, y: AT.y, w: W / 8, h: H };
  const shades = shadesOf(set, v.shade);
  for (const o of v.ops) {
    if (o.op === 'clip') { win = o; continue; }
    if (o.op !== 'shape') continue;
    const d = o.d, ref = v.shapes[d.ptr - 1], shape = ref && decos.shps[ref.file]?.[ref.index];
    if (!shape) continue;
    drawShape(screen, shape, d.x, d.y, win, (d.flags & 1) !== 0, d.table ? shades[d.table - 1] ?? null : null, d.sw, d.sh);
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) out.set(screen.subarray((AT.y + y) * SCREEN_W + AT.x, (AT.y + y) * SCREEN_W + AT.x + W), y * W);
  return out;
}

/**
 * The timed scripts' pictures on a 320 x 200 screen: the colour of each pixel, -1 where none is. A picture whose
 * animation brings its own palette is given in true colour by the caller.
 */
export function composePictures(v: Pick<LolView, 'pictures' | 'parts'>, wsaOf: (name: string) => Wsa | undefined, cpsOf: (name: string) => Cps | undefined, colourOf: (i: number, own: Uint8Array | null) => number[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(SCREEN_W * SCREEN_H * 4), pictures = v.pictures;
  for (const p of v.parts) {
    const cps = cpsOf(p.name);
    if (!cps) continue;
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const dx = p.x + x, dy = p.y + y, sx = p.sx + x, sy = p.sy + y;
      if (dx < 0 || dy < 0 || dx >= SCREEN_W || dy >= SCREEN_H || sx < 0 || sy < 0 || sx >= SCREEN_W || sy >= SCREEN_H) continue;
      out.set([...colourOf(cps.pixels[sy * SCREEN_W + sx]!, cps.palette), 255], 4 * (dy * SCREEN_W + dx));
    }
  }
  for (const p of pictures) {
    const w = wsaOf(p.name), frame = w?.frames[p.frame % Math.max(1, w.frames.length)];
    if (!w || !frame) continue;
    for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) {
      const sx = p.x + w.x + x, sy = p.y + w.y + y, c = frame[y * w.width + x]!;
      if (sx < 0 || sy < 0 || sx >= SCREEN_W || sy >= SCREEN_H || (p.clear && !c)) continue;
      out.set([...colourOf(c, w.palette), 255], 4 * (sy * SCREEN_W + sx));
    }
  }
  return out;
}

interface Cps { pixels: Uint8Array; palette: Uint8Array | null }

/** the text window and its buttons on a 320 x 200 screen; the button's own frame and fill are ours */
export function composeBox(box: LolView['box'], font: Font): Uint8Array {
  const screen = new Uint8Array(SCREEN_W * SCREEN_H);
  const print = (t: ArrayLike<number>, x: number, y: number, fg: number, bg: number) => drawText(screen, font, t, x, y, fg, bg, box.spacing, box.colours);
  for (const l of box.lines) print(l.t, l.x, l.y, l.fg, l.bg);
  box.buttons?.labels.forEach((label, i) => {
    const { x, y } = box.buttons!.places[i]!;
    for (let r = 0; r < BUTTON.h; r++) screen.fill(251, SCREEN_W * (y + r) + x, SCREEN_W * (y + r) + x + BUTTON.w);
    print(label, x + 37 - (textWidth(font, label, box.spacing) >> 1), y + 2, box.buttons!.selected === i + 1 ? 0x90 : 0xfe, 0);
  });
  return screen;
}

export async function createLolView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const get = async <T>(p: string) => { const r = await fetch(`${ctx.assetBase}/${p}`); if (!r.ok) throw new Error(`${p}: ${r.status}; run \`npm run lol:extract\``); return await r.json() as T; };
  const { parseDecos, parseFiles, parseText } = await import('./level-data');
  const { decodeWsa } = await import('../wsa');
  const { decodeKyraBitmap } = await import('../kyra-bitmap');
  const { parseFont } = await import('../text');
  const decos = parseDecos(await get('deco.json'));
  const text = parseText(await get('text.json'));
  const font = parseFont(text.font), colour = (i: number) => [0, 1, 2].map(k => (text.palette[3 * i + k]! << 2) | (text.palette[3 * i + k]! >> 4));
  const panel = document.createElement('canvas');
  panel.width = 320; panel.height = 200;
  const pc = panel.getContext('2d')!;
  const sets = new Map<string, Paint | null>();
  const files = parseFiles(await get('tim.json')), wsas = new Map<string, Wsa>();
  const wsaOf = (name: string) => wsas.get(name) ?? (files[name] ? (wsas.set(name, decodeWsa(files[name]!)), wsas.get(name)) : undefined);
  const cpss = new Map<string, Cps>();
  const cpsOf = (name: string) => {
    const file = files[name];
    if (!cpss.has(name) && file) cpss.set(name, { pixels: decodeKyraBitmap(file), palette: file[8]! | file[9]! ? file.slice(10, 10 + 768) : null });
    return cpss.get(name);
  };
  const over = document.createElement('canvas');
  over.width = 320; over.height = 200;
  const oc = over.getContext('2d')!;
  const small = document.createElement('canvas');
  small.width = W; small.height = H;
  const s = small.getContext('2d')!;
  let reading = false;                                   // text or buttons wait: a click anywhere counts
  return {
    render(view) {
      const v = view as LolView;
      reading = v.box.more || v.box.waiting;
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
      c.fillText('No party, items or people yet.', 200 * k, 195 * k);
      if (v.pictures.length || v.parts.length) {
        const scene = !v.palette ? null : (v.palette.endsWith('.WSA') ? wsaOf(v.palette)?.palette : cpsOf(v.palette)?.palette) ?? null;
        // the screen's colours: the wall set's in the lower half, the play picture's above
        const rgba = composePictures(v, wsaOf, cpsOf, (i, shared) => { const own = scene ?? shared; return own ? [0, 1, 2].map(n => (own[3 * i + n]! << 2) | (own[3 * i + n]! >> 4)) : i < 128 && set.palette[i] ? [...set.palette[i]!] : colour(i); });
        oc.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, 320, 200), 0, 0);
        c.drawImage(over, 0, 0, 320 * k, 200 * k);
      }
      const box = composeBox(v.box, font), bimg = pc.createImageData(320, 200);
      for (let i = 0; i < box.length; i++) if (box[i]) bimg.data.set([...colour(box[i]!), 255], 4 * i);
      pc.putImageData(bimg, 0, 0);
      c.drawImage(panel, 0, 0, 320 * k, 200 * k);
      if (v.box.more || (v.box.waiting && !v.box.buttons)) {
        c.fillStyle = '#ccc';
        c.fillText('(more)', 300 * k, 182 * k);
      }
    },
    pointer(e) {
      const k = ctx.canvas.width / 320, x = Math.floor(e.x / k), y = Math.floor(e.y / k);
      if (e.type === 'down' && (reading || (x >= AT.x && y >= AT.y && x < AT.x + W && y < AT.y + H))) ctx.command({ kind: 'click', at: { x, y } });
    },
    dispose() {},
  };
}

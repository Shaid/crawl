/** The picture: a 320x200 buffer of palette indices and the drawing of the interpreter's bitmap resources. */
import { G, Mem, type Ram } from '../vm/index.ts';

export const WIDTH = 320;
export const HEIGHT = 200;

export class Screen {
  readonly pixels: Uint8Array;
  /** bitmap types met that are not drawn */
  readonly unknown = new Set<number>();
  constructor(pixels = new Uint8Array(WIDTH * HEIGHT)) { this.pixels = pixels; }

  fill(x1: number, y1: number, x2: number, y2: number, colour: number): void {
    for (let y = Math.max(0, y1); y <= Math.min(HEIGHT - 1, y2); y++) {
      const from = Math.max(0, x1), to = Math.min(WIDTH - 1, x2);
      if (to >= from) this.pixels.fill(colour, y * WIDTH + from, y * WIDTH + to + 1);
    }
  }

  /**
   * The element at `elem`: bitmap pointer at +8 (top byte = mirrored), position at +c, +e, clipped to the four
   * words at the clip variable. Types: 00/02 four bits per pixel, 10/12 the same with a palette bank byte,
   * 14/16 eight bits, 01 a solid block; the even-numbered "0" of each pair treats colour 0 as transparent.
   */
  blit(r: Ram, elem: number): void {
    // pixel reads go straight to the bytes: this is the hot loop
    const mem = (r.store as Mem).bytes;
    const pointer = r.r32(elem + 8) & 0xffffff;
    const at = pointer + r.r32s(pointer);
    const type = r.r8(at);
    const width = r.r16s(at + 2) + 1, height = r.r16s(at + 4) + 1;
    const x = r.r16s(elem + 0x0c), y = r.r16s(elem + 0x0e);
    const mirrored = r.r8(elem + 8) !== 0;
    const x1 = Math.max(0, r.r16s(G.clip)), y1 = Math.max(0, r.r16s(G.clip + 2));
    const x2 = Math.min(WIDTH - 1, r.r16s(G.clip + 4)), y2 = Math.min(HEIGHT - 1, r.r16s(G.clip + 6));
    const raw = type === 0x00 || type === 0x02;
    const four = raw || type === 0x10 || type === 0x12;
    if (!four && type !== 0x14 && type !== 0x16 && type !== 0x01) { this.unknown.add(type); return; }
    const bank = raw ? 0 : r.r8(at + 6);
    const start = at + (raw ? 6 : 8);
    const clear = type === 0x00 || type === 0x10 || type === 0x14;
    const rowBytes = four ? width >> 1 : width;
    for (let py = Math.max(y, y1); py <= Math.min(y + height - 1, y2); py++) {
      const row = start + (py - y) * rowBytes;
      for (let px = Math.max(x, x1); px <= Math.min(x + width - 1, x2); px++) {
        const sx = mirrored ? width - 1 - (px - x) : px - x;
        let colour: number;
        if (type === 0x01) colour = mem[at + 1]!;
        else if (four) {
          const b = mem[row + (sx >> 1)]!;
          const n = sx & 1 ? b & 0x0f : b >> 4;
          if (n === 0) { if (clear) continue; colour = 0; } else colour = (bank & 0xf0) | ((bank + n) & 0x0f);
        } else {
          colour = mem[row + sx]!;
          if (colour === 0 && clear) continue;
        }
        this.pixels[py * WIDTH + px] = colour;
      }
    }
  }

  /** the palette in VM memory ([R, G, 0, B] per colour, seven bits each) as RGBA */
  rgba(r: Ram, out = new Uint8ClampedArray(WIDTH * HEIGHT * 4)): Uint8ClampedArray {
    const pal = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const c = G.palCur + i * 4;
      pal.set([r.r8(c) * 2, r.r8(c + 1) * 2, r.r8(c + 3) * 2], i * 3);
    }
    for (let i = 0; i < this.pixels.length; i++) {
      const c = this.pixels[i]! * 3;
      out.set([pal[c]!, pal[c + 1]!, pal[c + 2]!, 255], i * 4);
    }
    return out;
  }
}

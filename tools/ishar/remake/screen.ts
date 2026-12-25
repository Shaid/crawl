/** The picture: a 320x200 buffer of palette indices and the drawing of the interpreter's bitmap resources. */
import { G, Mem, type Ram } from '../vm/index.ts';
import { drawCost, fillCost } from './pacing.ts';

export const WIDTH = 320;
export const HEIGHT = 200;

export class Screen {
  readonly pixels: Uint8Array;
  /** bitmap types met that are not drawn */
  readonly unknown = new Set<number>();
  constructor(pixels = new Uint8Array(WIDTH * HEIGHT)) { this.pixels = pixels; }
  /** what the drawing since the start would have cost the machine (see `pacing.ts`) */
  work = { slots: 0, instructions: 0 };

  fill(x1: number, y1: number, x2: number, y2: number, colour: number): void {
    fillCost(this.work, x2 - x1 + 1, y2 - y1 + 1);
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
    drawCost(this.work, type, Math.min(width, x2 - x + 1, x + width - x1), Math.min(height, y2 - y + 1, y + height - y1), mirrored);
    const bank = raw ? 0 : r.r8(at + 6);
    const start = at + (raw ? 6 : 8);
    const clear = type === 0x00 || type === 0x10 || type === 0x14;
    const rowBytes = four ? width >> 1 : width;
    const under = new Uint8Array(WIDTH);
    for (let py = Math.max(y, y1); py <= Math.min(y + height - 1, y2); py++) {
      const row = start + (py - y) * rowBytes;
      if (type === 0x12) under.set(this.pixels.subarray(py * WIDTH, (py + 1) * WIDTH));
      for (let px = Math.max(x, x1); px <= Math.min(x + width - 1, x2); px++) {
        const sx = mirrored ? width - 1 - (px - x) : px - x;
        let colour: number;
        if (type === 0x01) colour = mem[at + 1]!;
        else if (four) {
          // The original adds the low nibble of the bank to the stored picture when it loads the script, sixteen
          // bits (four pixels) at a time, so a carry runs into the pixel on the left but not past the word. In a
          // see-through picture empty pixels get nothing added, only a neighbour's carry.
          const k = (py - y) * rowBytes + (sx >> 1), word = start + (k & ~1);
          const stored = mem[word]! << 8 | mem[word + 1]!;
          let add = (bank & 0x0f) * 0x1111;
          if (clear) for (let nibble = 0xf000; nibble; nibble >>= 4) if (!(stored & nibble)) add &= ~nibble;
          const n = ((stored + add) >> (12 - 4 * ((k & 1) * 2 + (sx & 1)))) & 0x0f;
          if (n === 0 && clear) continue;
          colour = (bank & 0xf0) | n;
        } else {
          colour = mem[row + sx]!;
          if (colour === 0 && clear) continue;
        }
        this.pixels[py * WIDTH + px] = colour;
      }
      // A defect of the original, kept: routine 0xD578 loses the pixel shift when it fills bit 6 of the colour from
      // the bank of an opaque four-bit picture, so that bit lands up to 15 pixels to the left of the picture.
      const shift = x & 15, from = Math.max(x, x1), to = Math.min(x + width - 1, x2);
      if (type === 0x12 && shift && bank & 0x40 && to >= from) this.shiftBit6(py * WIDTH, from, to, shift, under);
    }
  }

  private shiftBit6(row: number, from: number, to: number, shift: number, under: Uint8Array): void {
    for (let px = from; px <= to; px++) this.pixels[row + px] = (this.pixels[row + px]! & ~0x40) | (under[px]! & 0x40);
    for (let at = row + from - shift; at <= row + to - shift; at++) if (at >= 0) this.pixels[at] = this.pixels[at]! | 0x40;
  }

  /** the palette in VM memory ([R, G, 0, B] per colour, seven bits each) as RGBA */
  rgba(r: Ram, other?: { pixels: Uint8Array; palette: Uint8Array }): Uint8ClampedArray {
    const out = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    const pixels = other?.pixels ?? this.pixels;
    const palette = other?.palette ?? (r.store as Mem).bytes.subarray(G.palCur, G.palCur + 1024);
    const pal = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) pal.set([palette[i * 4]! * 2, palette[i * 4 + 1]! * 2, palette[i * 4 + 3]! * 2], i * 3);
    for (let i = 0; i < pixels.length; i++) {
      const c = pixels[i]! * 3;
      out.set([pal[c]!, pal[c + 1]!, pal[c + 2]!, 255], i * 4);
    }
    return out;
  }
}

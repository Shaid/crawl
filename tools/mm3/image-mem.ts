/** The game's memory as one flat image of the data segment, for play (the ports run on `Mem`). */
import { A4V, type Mem } from './rules-mem';

/** DATA hunk as declared (stored bytes plus the zero tail), with A4 at +0x7FFE; room below and above for reads the game makes past a table */
export const DATA_BASE = A4V - 0x7ffe;
export const DATA_LEN = 0xf278;

export class ImageMem implements Mem {
  readonly bytes = new Uint8Array(DATA_LEN);
  private at(a: number) {
    const i = a - DATA_BASE;
    if (i < 0 || i >= DATA_LEN) throw new Error(`outside the data segment: A4${a - A4V >= 0 ? '+' : ''}${a - A4V}`);
    return i;
  }
  r8(a: number) { return this.bytes[this.at(a)]; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  r32(a: number) { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  w8(a: number, v: number) { this.bytes[this.at(a)] = v; }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v); }
  put(disp: number, data: Uint8Array) { this.bytes.set(data, this.at(A4V + disp)); }
}

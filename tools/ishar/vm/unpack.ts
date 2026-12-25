/**
 * The 0xA1 packer as Ishar's interpreter reads it (its routine at T.X 0xa52a), for the offline extractor.
 * The original streams the file through a 8000-byte buffer and, at the end of the file, keeps decoding whatever
 * the last refill left there; reproducing that gives the same last bytes it does.
 */
const CHUNK = 0x1f40;

/** unpack `size` bytes from `stream` (the file after its headers: an 8-byte bit-width table, then the bits) */
export function unpackA1(stream: Uint8Array, size: number): Uint8Array {
  const buf = new Uint8Array(CHUNK);
  let filled = 0;
  const refill = () => {
    const next = stream.subarray(filled, filled + CHUNK);
    buf.set(next);
    filled += next.length;
  };
  refill();
  const widths = buf.slice(0, 8);
  let at = 8;
  // bits wait in the upper half of a 32-bit register and are rotated down, sixteen at a time from the buffer
  let reg = 0, left = 0;
  const rol = (v: number, n: number) => (n ? ((v << n) | (v >>> (32 - n))) >>> 0 : v);
  const bits = (n: number): number => {
    if (left >= n) {
      left -= n;
      reg = rol((reg & 0xffff0000) >>> 0, n);
      return reg & 0xffff;
    }
    reg = rol((reg & 0xffff0000) >>> 0, left);
    let word: number;
    if (at >= CHUNK) { refill(); at = 0; }
    word = (buf[at]! << 8) | buf[at + 1]!;
    at += 2;
    // swap, load the new word below the collected bits, swap back
    reg = ((word << 16) | (reg & 0xffff)) >>> 0;
    const rest = n - left;
    left = 16 - rest;
    reg = rol(reg, rest);
    return reg & 0xffff;
  };

  const out = new Uint8Array(size);
  let p = 0;
  const put = (v: number) => { if (p < size) out[p] = v; p++; };
  const copy = (offset: number, count: number) => {
    for (let i = 0; i < count; i++) put(p - 1 - offset >= 0 ? out[p - 1 - offset]! : 0);
  };
  while (p < size) {
    if (bits(1)) {
      let count = 0, v: number;
      do { v = bits(2); count += v; } while (v === 3);
      for (let i = 0; i <= count; i++) put(bits(8));
      if (p >= size) break;
    }
    const code = bits(3);
    const width = widths[code]!;
    const short = code & 3;
    if (short) {
      copy(bits(width), short + 1);
    } else {
      const offset = bits(width);
      let count = 0, v: number;
      do { v = bits(3); count += v; } while (v === 7);
      copy(offset, count + 5);
    }
  }
  return out;
}

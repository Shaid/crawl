/**
 * LCW ("Format 80") decompression, as used by the Eye of the Beholder and Lands of Lore data files.
 *
 * Our own code, written from the decompressor in the retail DOS `EOB.EXE` of Eye of the Beholder (root code, segment
 * 1d9a, offset 0x13; a far routine taking source pointer, destination pointer and output size). It is checked against
 * that routine run under Unicorn: `tools/eotb/codec_oracle/lcw.py` and `tools/eotb/__tests__/lcw.test.ts`.
 *
 * Commands (first byte c; all words little-endian):
 *   0cccpppp pppppppp   copy ccc+3 bytes from `p` bytes behind the write position
 *   10cccccc            c = 0x80: end of stream; otherwise copy c & 0x3f literal bytes from the source
 *   11cccccc pos        copy (c & 0x3f)+3 bytes from output position `pos`          (c = 0xc0..0xfd)
 *   0xfe count value    fill `count` bytes with `value`
 *   0xff count pos      copy `count` bytes from output position `pos`
 * Copies run byte by byte forwards, so a source that overlaps the write position repeats.
 *
 * `expectedSize` is the routine's size argument: no more than that is written, and decoding stops when it is reached.
 * Without it there is no limit. Where the game's routine would read memory we do not have (a source byte past the end
 * of `src`, a copy from outside the output written so far), the byte read here is 0.
 */
export function decompressLCW(src: Uint8Array, expectedSize?: number): Uint8Array {
  const limit = expectedSize ?? Number.POSITIVE_INFINITY;
  let out = new Uint8Array(expectedSize || Math.max(64, src.length * 4));
  let length = 0;
  let at = 0;

  const byte = () => src[at++] ?? 0;
  const word = () => {
    const low = byte();
    return low | (byte() << 8);
  };
  /** Makes room for `count` more bytes, cut to what the limit still allows. */
  const reserve = (count: number) => {
    const n = Math.min(count, limit - length);
    if (length + n > out.length) {
      const grown = new Uint8Array(Math.max(out.length * 2, length + n));
      grown.set(out);
      out = grown;
    }
    return n;
  };
  const copy = (from: number, count: number) => {
    for (let n = reserve(count); n > 0; n--) out[length++] = (from >= 0 ? out[from++] : (from++, 0)) ?? 0;
  };

  while (at < src.length && length < limit) {
    const c = byte();
    if (c < 0x80) {
      const back = ((c & 0x0f) << 8) | byte();
      copy(length - back, (c >> 4) + 3);
    } else if (c === 0x80) {
      break;
    } else if (c < 0xc0) {
      for (let n = reserve(c & 0x3f); n > 0; n--) out[length++] = byte();
    } else if (c === 0xfe) {
      const count = word();
      const value = byte();
      const n = reserve(count);
      out.fill(value, length, length + n);
      length += n;
    } else if (c === 0xff) {
      const count = word();
      copy(word(), count);
    } else {
      copy(word(), (c & 0x3f) + 3);
    }
  }
  return out.slice(0, length);
}

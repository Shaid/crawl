/**
 * MM2 Super Famicom (Japan) picture codec, ported from the game's own decoder `$00:AA0C` (main loop `$AA81`, symbol reader `$AC3D`, run-length reader
 * `$ACD8`, run painter `$AD74`, tile assembly `$AAD5`). Spec: docs/mm2/snes/data-structure.md JP section 5.2. Browser-safe; no retail bytes stored.
 *
 * Stream: `type w h` (three bytes; `type` is only the initial context, `w`/`h` the size in tiles), then an MSB-first bit stream of (colour, run) pairs that
 * paints the `w*8 x h*8` image as one linear sequence of pixels (a run may wrap to the next row):
 *  - colour (0..15; 0 = leave the pixel clear) = a move-to-front rank `k` under the context of the previous colour (initially `type`), read as
 *    `1x` (k = x), `00x` (2 + x), `010xx` (4 + xx), `011xxx` (8 + xxx). Each context owns a 16-entry list, initialised from the ROM table at `$00:A90B`
 *    (file 0x290B, 256 bytes); the colour is `list[ctx][k]` and moves to the front of its list.
 *  - run length = Elias-gamma with a unary prefix of ones: `c` ones, a zero, then `c` value bits; length = (1 << c) + value.
 *  Decoding ends when the pixel count reaches `w*8*h*8`. The four bitplanes the game keeps at `$7F:4000/5000/6000/7000` are the bits of the colour; the tile
 *  assembly turns them into row-major SNES 4bpp tiles, which is what `jpPictureTiles` returns.
 * The game's routine is the oracle: `decodeJpPicture` (jppictures.ts) runs it on the 65816 interpreter and the test compares the two byte for byte.
 */
/** `$00:A90B` in the file: the initial move-to-front lists (16 contexts x 16 colours) */
export const JP_MTF_TABLE = 0x290b;

export interface JpDecoded {
  wt: number;
  ht: number;
  /** one colour index (0..15) per pixel, `wt*8` wide */
  px: Uint8Array;
  /** offset of the first byte after the stream's last used bit */
  end: number;
}

/** Decode the stream at file offset `start`. Throws when the stream ends before the picture is full. */
export function jpDecodeStream(rom: Uint8Array, start: number): JpDecoded {
  const wt = rom[start + 1], ht = rom[start + 2], total = wt * ht * 64;
  const px = new Uint8Array(total);
  const lists = Uint8Array.from(rom.subarray(JP_MTF_TABLE, JP_MTF_TABLE + 256));
  let ptr = start + 3, bit = 0, ctx = rom[start];
  const getBit = (): number => {
    if (ptr >= rom.length) throw new Error('jp picture: stream runs past the ROM');
    const b = (rom[ptr] >> (7 - bit)) & 1;
    if (++bit === 8) { bit = 0; ptr++; }
    return b;
  };
  const getBits = (n: number): number => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | getBit(); return v; };
  let pos = 0;
  while (pos < total) {
    // colour
    const k = getBit() ? getBit() : getBit() ? (getBit() ? 8 + getBits(3) : 4 + getBits(2)) : 2 + getBit();
    const base = ctx * 16, s = lists[base + k];
    for (let i = k; i > 0; i--) lists[base + i] = lists[base + i - 1];
    lists[base] = s;
    ctx = s;
    // run length
    let c = 0;
    while (getBit()) c++;
    const len = (1 << c) + getBits(c);
    if (s) px.fill(s, pos, Math.min(total, pos + len));
    pos += len;
  }
  return { wt, ht, px, end: ptr + (bit ? 1 : 0) };
}

/** The decoded picture as the game leaves it in WRAM: `wt*ht` SNES 4bpp tiles (32 bytes), row-major. */
export function jpPictureTiles(d: JpDecoded): Uint8Array {
  const { wt, ht, px } = d, W = wt * 8, out = new Uint8Array(wt * ht * 32);
  for (let ty = 0; ty < ht; ty++) for (let tx = 0; tx < wt; tx++) {
    const o = (ty * wt + tx) * 32;
    for (let r = 0; r < 8; r++) {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
      for (let x = 0; x < 8; x++) {
        const v = px[(ty * 8 + r) * W + tx * 8 + x], s = 7 - x;
        b0 |= (v & 1) << s; b1 |= ((v >> 1) & 1) << s; b2 |= ((v >> 2) & 1) << s; b3 |= ((v >> 3) & 1) << s;
      }
      out[o + 2 * r] = b0; out[o + 2 * r + 1] = b1; out[o + 16 + 2 * r] = b2; out[o + 16 + 2 * r + 1] = b3;
    }
  }
  return out;
}

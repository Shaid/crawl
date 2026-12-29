/**
 * Picture formats of Wizardry 7 Gold (Windows). All little-endian; see
 * docs/wizardry7/pc/data-structure.md. Pixels are 8-bit indices into PALETTE.DEF.
 */

export interface Image {
  width: number;
  height: number;
  /** width * height palette indices, row by row. */
  pixels: Uint8Array;
}

/** One 5-byte placement record of an environment set. */
export interface Piece {
  image: number;
  /** destination column in 8-pixel units, signed; `clip` is added to it */
  destX: number;
  /** destination row in pixels, signed */
  destY: number;
  /** source columns skipped, in 8-pixel units */
  clip: number;
  /** width drawn, in 8-pixel units; 0 = draw nothing */
  width: number;
}

export interface MazeSet {
  images: Image[];
  pieces: Piece[];
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** PALETTE.DEF: 256 RGB triples of 6-bit values. */
export function parsePalette(bytes: Uint8Array): Rgb[] {
  if (bytes.length !== 768) throw new Error(`palette: ${bytes.length} bytes, expected 768`);
  const up = (v: number): number => Math.floor((v * 255 + 31) / 63);
  return Array.from({ length: 256 }, (_, i) => ({
    r: up(bytes[i * 3]!),
    g: up(bytes[i * 3 + 1]!),
    b: up(bytes[i * 3 + 2]!),
  }));
}

/**
 * An environment set (MAZEDATA.VGA, TOWNDATA.VGA, ...): u16 image count, u16 piece
 * count, image records {u16 paragraph, u16 offset, u8 width/8, u8 height}, piece
 * records, then raw pixels.
 */
export function parseMazeSet(bytes: Uint8Array): MazeSet {
  const d = view(bytes);
  const nImages = d.getUint16(0, true);
  const nPieces = d.getUint16(2, true);
  const piecesAt = 4 + nImages * 6;
  const images: Image[] = [];
  for (let i = 0; i < nImages; i++) {
    const at = 4 + i * 6;
    const offset = d.getUint16(at, true) * 16 + d.getUint16(at + 2, true);
    const width = bytes[at + 4]! * 8;
    const height = bytes[at + 5]!;
    if (offset + width * height > bytes.length) throw new Error(`maze set: image ${i} passes end of file`);
    images.push({ width, height, pixels: bytes.subarray(offset, offset + width * height) });
  }
  const pieces: Piece[] = [];
  for (let i = 0; i < nPieces; i++) {
    const at = piecesAt + i * 5;
    pieces.push({
      image: bytes[at]!,
      destX: d.getInt8(at + 1),
      destY: d.getInt8(at + 2),
      clip: bytes[at + 3]!,
      width: bytes[at + 4]!,
    });
  }
  return { images, pieces };
}

/** The 64,000-byte full screens (MAINSCRN.VGA and so on). */
export function parseScreen(bytes: Uint8Array): Image {
  if (bytes.length !== 64000) throw new Error(`screen: ${bytes.length} bytes, expected 64000`);
  return { width: 320, height: 200, pixels: bytes };
}

/**
 * MON##.PIC: u16 frame count, frames {u8 width/8, u8 height/8, u32 offset}, raw pixels.
 * Returns null for the variant that starts with a u32 payload length (not decoded).
 */
export function parsePic(bytes: Uint8Array): Image[] | null {
  const d = view(bytes);
  if (bytes.length >= 4 && d.getUint32(0, true) === bytes.length - 4) return null;
  const n = d.getUint16(0, true);
  const frames: Image[] = [];
  for (let i = 0; i < n; i++) {
    const at = 2 + i * 6;
    const width = bytes[at]! * 8;
    const height = bytes[at + 1]! * 8;
    const offset = d.getUint32(at + 2, true);
    if (offset < 2 + n * 6 || offset + width * height > bytes.length) {
      throw new Error(`pic: frame ${i} passes end of file`);
    }
    frames.push({ width, height, pixels: bytes.subarray(offset, offset + width * height) });
  }
  return frames;
}

export function toRgba(img: Image, palette: Rgb[], transparent = 255): Uint8Array {
  const out = new Uint8Array(img.width * img.height * 4);
  for (let i = 0; i < img.pixels.length; i++) {
    const p = img.pixels[i]!;
    const c = palette[p]!;
    out.set([c.r, c.g, c.b, p === transparent ? 0 : 255], i * 4);
  }
  return out;
}

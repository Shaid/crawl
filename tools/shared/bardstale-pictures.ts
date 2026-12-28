/**
 * The packed pictures of The Bard's Tale I, II and III (Amiga).
 * Written from the games' own programs; format and evidence in docs/bardstale-pictures.md.
 */

/** A read position that calls move on. */
export interface Cursor { v: number }

export const BARDSTALE_PICTURE_WIDTH = 112;
export const BARDSTALE_PICTURE_HEIGHT = 88;

const ROW_BYTES = BARDSTALE_PICTURE_WIDTH / 8;
const PLANE_BYTES = ROW_BYTES * BARDSTALE_PICTURE_HEIGHT;
const PICTURE_BYTES = PLANE_BYTES * 4;
const PALETTE_BYTES = 32;

function u16(b: Uint8Array, o: number): number {
  if (o < 0 || o + 2 > b.length) throw new Error(`Bard's Tale picture: read past the end at ${o}`);
  return (b[o] << 8) | b[o + 1];
}
function u32(b: Uint8Array, o: number): number {
  return u16(b, o) * 0x10000 + u16(b, o + 2);
}
function words(b: Uint8Array, o: number): number[] {
  return Array.from({ length: PALETTE_BYTES / 2 }, (_, i) => u16(b, o + 2 * i));
}

/** Start of entry `index` in a file that opens with a table of long offsets; the first offset is the table's own size. */
function entryStart(b: Uint8Array, index: number, notPictures: number): number {
  const count = Math.floor(u32(b, 0) / 4) - notPictures;
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new Error(`Bard's Tale picture: no picture ${index}, the file has ${count}`);
  }
  return u32(b, index * 4);
}

// ── Bard's Tale I and II: a Huffman tree stored with the data ──

type Node = number | [Node, Node];

/** The programs keep room for this many nodes below the root. */
const MAX_NODES = 0x300;

/**
 * Bits are taken from the top of each byte. A 1 in the tree is a leaf (8 bits of value follow), a 0 a branch: the side
 * taken on a 0, one bit without a meaning, then the side taken on a 1. The cursor always stands on the first byte no bit has been taken from.
 * The 8-byte head of a packed block (long: unpacked size; long: not read by the programs) comes before the tree and is not
 * read here.
 */
export class BardstaleHuffmanDecoder {
  private readonly bytes: Uint8Array;
  private readonly at: Cursor;
  private readonly root: Node;
  private current = 0;
  private bitsLeft = 0;
  private nodes = 0;

  constructor(bytes: Uint8Array, at: Cursor) {
    this.bytes = bytes;
    this.at = at;
    this.root = this.readNode();
  }

  private bit(): number {
    if (this.bitsLeft === 0) {
      if (this.at.v < 0 || this.at.v >= this.bytes.length) throw new Error("Bard's Tale Huffman: data ends early");
      this.current = this.bytes[this.at.v++];
      this.bitsLeft = 8;
    }
    return (this.current >> --this.bitsLeft) & 1;
  }

  private readNode(): Node {
    if (this.bit()) {
      let value = 0;
      for (let i = 0; i < 8; i++) value = (value << 1) | this.bit();
      return value;
    }
    this.nodes += 2;
    if (this.nodes > MAX_NODES) throw new Error("Bard's Tale Huffman: too many nodes in the tree");
    const zero = this.readNode();
    this.bit();
    return [zero, this.readNode()];
  }

  /** The next `size` bytes of the stream. */
  decode(size: number): Uint8Array {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      let node = this.root;
      while (typeof node !== 'number') node = node[this.bit()];
      out[i] = node;
    }
    return out;
  }
}

/** BT1's run lengths: 0 ends, 0x80 + n copies n bytes, n repeats the next byte n times. */
export function decodeBardstaleRLE(src: Uint8Array, at: Cursor): Uint8Array {
  const out: number[] = [];
  const next = (): number => {
    if (at.v < 0 || at.v >= src.length) throw new Error("Bard's Tale run lengths: no end mark");
    return src[at.v++];
  };
  for (let control = next(); control !== 0; control = next()) {
    if (control & 0x80) {
      for (let n = control & 0x7f; n > 0; n--) out.push(next());
    } else {
      const value = next();
      for (let n = control; n > 0; n--) out.push(value);
    }
  }
  return Uint8Array.from(out);
}

export interface BardstalePicture {
  /** The still picture: four whole bitplanes one after the other, lowest first; 14 bytes a row, 88 rows. */
  basePicture: Uint8Array;
  /** 16 Amiga colour words. */
  paletteWords: number[];
}

/** BT2: each long holds 8 pixels, the leftmost in the lowest four bits. Then every row is a difference to the row above. */
function unmixBard2(packed: Uint8Array): Uint8Array {
  const out = new Uint8Array(PICTURE_BYTES);
  for (let i = 0; i < PLANE_BYTES; i++) {
    for (let pixel = 0; pixel < 8; pixel++) {
      const pair = packed[i * 4 + 3 - (pixel >> 1)];
      const colour = pixel & 1 ? pair >> 4 : pair & 15;
      for (let plane = 0; plane < 4; plane++) {
        if ((colour >> plane) & 1) out[plane * PLANE_BYTES + i] |= 0x80 >> pixel;
      }
    }
  }
  for (let plane = 0; plane < 4; plane++) {
    for (let i = ROW_BYTES; i < PLANE_BYTES; i++) {
      out[plane * PLANE_BYTES + i] ^= out[plane * PLANE_BYTES + i - ROW_BYTES];
    }
  }
  return out;
}

/** One picture of `bards_data/pics` of Bard's Tale I or II. The animation that follows the still picture is not read. */
export function loadBard12Picture(dump: Uint8Array, pictureIndex: number, bardVersion: 1 | 2): BardstalePicture {
  const start = entryStart(dump, pictureIndex, 0);
  const unpackedSize = u32(dump, start);
  // BT1's still picture has no fixed packed size, so its whole block is unpacked, as the program does.
  const bodySize = bardVersion === 1 ? unpackedSize - PALETTE_BYTES : PICTURE_BYTES;
  if (bodySize <= 0 || unpackedSize < PALETTE_BYTES + bodySize) {
    throw new Error(`Bard's Tale picture ${pictureIndex}: only ${unpackedSize} bytes, an empty entry`);
  }
  if (unpackedSize > 0x10000) throw new Error(`Bard's Tale picture ${pictureIndex}: impossible size ${unpackedSize}`);
  const stream = new BardstaleHuffmanDecoder(dump, { v: start + 8 });
  const paletteWords = words(stream.decode(PALETTE_BYTES), 0);
  const body = stream.decode(bodySize);
  const basePicture = bardVersion === 1 ? decodeBardstaleRLE(body, { v: 0 }) : unmixBard2(body);
  if (basePicture.length !== PICTURE_BYTES) {
    throw new Error(`Bard's Tale picture ${pictureIndex}: ${basePicture.length} bytes instead of ${PICTURE_BYTES}`);
  }
  return { basePicture, paletteWords };
}

// ── Bard's Tale III: a sliding window with adaptive Huffman codes ──

const WINDOW = 0x1000;
const LONGEST = 60;
/** 256 byte values, then the match lengths 3 to 60. */
const SYMBOLS = 256 + LONGEST - 2;
const NODES = SYMBOLS * 2 - 1;
const ROOT = NODES - 1;
/**
 * At this weight the program halves all weights and builds the tree anew, but its own routine for that leaves the tree out of
 * order. No picture has enough codes to get there (at most 19,712 of 32,454), so it is an error here.
 */
const FULL = 0x8000;

/** Code lengths of the upper six bits of a match distance: [bits, how many codes]. The codes count upwards. */
const DISTANCE_CODES = [[3, 1], [4, 3], [5, 8], [6, 12], [7, 24], [8, 16]] as const;

function distanceTables(): { high: Uint8Array; bits: Uint8Array } {
  const high = new Uint8Array(256);
  const bits = new Uint8Array(256);
  let at = 0;
  let code = 0;
  for (const [length, count] of DISTANCE_CODES) {
    for (let i = 0; i < count; i++, code++) {
      const end = at + (256 >> length);
      high.fill(code, at, end);
      bits.fill(length, at, end);
      at = end;
    }
  }
  return { high, bits };
}

/** Nodes stand in order of weight; the two children of a branch are neighbours; a child of NODES + s is the symbol s. */
class AdaptiveTree {
  private readonly weight = new Uint16Array(NODES + 1);
  private readonly child = new Uint16Array(NODES);
  /** Parent of a node, or of a symbol at NODES + s. */
  private readonly parent = new Uint16Array(NODES + SYMBOLS);

  constructor() {
    for (let s = 0; s < SYMBOLS; s++) {
      this.weight[s] = 1;
      this.child[s] = NODES + s;
    }
    for (let node = SYMBOLS, pair = 0; node < NODES; node++, pair += 2) {
      this.weight[node] = this.weight[pair] + this.weight[pair + 1];
      this.child[node] = pair;
    }
    this.weight[NODES] = 0xffff;
    this.linkParents();
  }

  private linkParents(): void {
    for (let node = 0; node < NODES; node++) this.adopt(node);
    this.parent[ROOT] = 0;
  }

  private adopt(node: number): void {
    const child = this.child[node];
    this.parent[child] = node;
    if (child < NODES) this.parent[child + 1] = node;
  }

  private count(symbol: number): void {
    if (this.weight[ROOT] === FULL) throw new Error("Bard's Tale III: more codes than one block can hold");
    let node = this.parent[NODES + symbol];
    do {
      const weight = ++this.weight[node];
      let other = node;
      while (weight > this.weight[other + 1]) other++;
      if (other !== node) {
        this.weight[node] = this.weight[other];
        this.weight[other] = weight;
        const moved = this.child[node];
        this.child[node] = this.child[other];
        this.child[other] = moved;
        this.adopt(node);
        this.adopt(other);
        node = other;
      }
      node = this.parent[node];
    } while (node !== 0);
  }

  read(bit: () => number): number {
    let node = this.child[ROOT];
    while (node < NODES) node = this.child[node + bit()];
    const symbol = node - NODES;
    this.count(symbol);
    return symbol;
  }
}

/** The unpacker of `bard3`: `size` bytes from the stream that starts at `start` (after the long that holds the size). */
export function unpackBard3(src: Uint8Array, start: number, size: number): Uint8Array {
  let position = start * 8;
  const bit = (): number => {
    const byte = position >> 3;
    if (byte >= src.length) throw new Error("Bard's Tale III: data ends early");
    return (src[byte] >> (7 - (position++ & 7))) & 1;
  };
  const tree = new AdaptiveTree();
  const distance = distanceTables();
  const window = new Uint8Array(WINDOW).fill(0x20, 0, WINDOW - LONGEST);
  let put = WINDOW - LONGEST;
  // The program finishes the match it is in and so may write past the size it was given.
  const out = new Uint8Array(size + LONGEST);
  let done = 0;
  const emit = (value: number): void => {
    out[done++] = value;
    window[put] = value;
    put = (put + 1) % WINDOW;
  };
  while (done < size) {
    const symbol = tree.read(bit);
    if (symbol < 256) {
      emit(symbol);
      continue;
    }
    let code = 0;
    for (let i = 0; i < 8; i++) code = (code << 1) | bit();
    const high = distance.high[code];
    // The eight bits just read hold the code and the first 8 - bits of the six low bits; the rest follow.
    for (let i = distance.bits[code] - 2; i > 0; i--) code = (code << 1) | bit();
    const back = (high << 6) | (code & 0x3f);
    let from = (put - back - 1 + WINDOW) % WINDOW;
    for (let i = symbol - 253; i > 0; i--) {
      emit(window[from]);
      from = (from + 1) % WINDOW;
    }
  }
  return out.slice(0, size);
}

export interface BardstaleBard3Picture {
  /** 4 frames of 56 x 88 bytes; the left pixel of a byte is its upper half. */
  subFrames: Uint8Array;
  /** 16 Amiga colour words. */
  paletteWords: number[];
}

/** File places of the code and data hunks of an Amiga executable with hunk 0 = code, hunk 1 = data. */
function codeAndData(exe: Uint8Array): { code: [number, number]; data: number } {
  const bad = (): Error => new Error("Bard's Tale III: not the program 'bard3'");
  if (u32(exe, 0) !== 0x3f3 || u32(exe, 4) !== 0) throw bad();
  let at = 20 + 4 * u32(exe, 8);
  if ((u32(exe, at) & 0x3fffffff) !== 0x3e9) throw bad();
  const code: [number, number] = [at + 8, at + 8 + 4 * u32(exe, at + 4)];
  at = code[1];
  if (u32(exe, at) === 0x3ec) {
    at += 4;
    for (let n = u32(exe, at); n !== 0; n = u32(exe, at)) at += 8 + 4 * n;
    at += 4;
  }
  if (u32(exe, at) === 0x3f2) at += 4;
  if ((u32(exe, at) & 0x3fffffff) !== 0x3ea) throw bad();
  return { code, data: at + 8 };
}

const ANY = -1;
/** lea table,a0; moveq #0,d1; move.b (a0,d0.w),d1; move.w d1,x(a5); cmp.w #$ff,d1: graphic number -> picture. */
const PICTURE_OF = [0x41f9, ANY, ANY, 0x7200, 0x1230, 0, 0x3b41, ANY, 0xb27c, 0xff];
/** lea table,a0; moveq #0,d1; move.b (a0,d0.w),d1; asl.l #5,d1; lea palettes,a0; add.l a0,d1: graphic number -> palette. */
const PALETTE_OF = [0x41f9, ANY, ANY, 0x7200, 0x1230, 0, 0xeb81, 0x41f9, ANY, ANY, 0xd288];

function findCode(exe: Uint8Array, from: number, to: number, pattern: number[]): number[] {
  const found: number[] = [];
  for (let at = from; at + pattern.length * 2 <= to; at += 2) {
    if (pattern.every((word, i) => word === ANY || u16(exe, at + 2 * i) === word)) found.push(at);
  }
  return found;
}

/** The program shows a graphic number; one table gives its picture, a second its palette. */
function bard3Palette(exe: Uint8Array, pictureIndex: number): number[] {
  const { code, data } = codeAndData(exe);
  const paletteUse = findCode(exe, code[0], code[1], PALETTE_OF);
  if (paletteUse.length !== 1) throw new Error("Bard's Tale III: the palette tables were not found");
  // The same routine looks the picture up a little earlier.
  const pictureUse = findCode(exe, code[0], paletteUse[0], PICTURE_OF).pop();
  if (pictureUse === undefined) throw new Error("Bard's Tale III: the picture table was not found");
  const pictures = data + u32(exe, pictureUse + 2);
  const numbers = data + u32(exe, paletteUse[0] + 2);
  const palettes = data + u32(exe, paletteUse[0] + 16);
  const graphic = exe.subarray(pictures, numbers).indexOf(pictureIndex);
  if (graphic < 0) throw new Error(`Bard's Tale III: no graphic uses picture ${pictureIndex}`);
  const at = palettes + PALETTE_BYTES * exe[numbers + graphic];
  if (at + PALETTE_BYTES > numbers) throw new Error(`Bard's Tale III: bad palette number for picture ${pictureIndex}`);
  return words(exe, at);
}

/** One picture of `all.pic`, with its palette out of the program `bard3`. */
export function loadBard3Picture(allPic: Uint8Array, bard3: Uint8Array, pictureIndex: number): BardstaleBard3Picture {
  const start = entryStart(allPic, pictureIndex, 1); // the last entry of the table is the file's end
  const size = u32(allPic, start);
  if (size !== PICTURE_BYTES * 4) throw new Error(`Bard's Tale III picture ${pictureIndex}: ${size} bytes unpacked`);
  const subFrames = unpackBard3(allPic, start + 4, size);
  // Frames 1 to 3 are stored as differences to the frame before.
  for (let i = PICTURE_BYTES; i < subFrames.length; i++) subFrames[i] ^= subFrames[i - PICTURE_BYTES];
  return { subFrames, paletteWords: bard3Palette(bard3, pictureIndex) };
}

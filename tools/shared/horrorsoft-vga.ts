/**
 * Unpacker and picture reader for the Amiga versions of Elvira, Elvira II and Waxworks.
 *
 * Written from the games' own programs (`runit`) and data files only; no other
 * implementation was read. Addresses and evidence: docs/horrorsoft-pkd-format.md.
 */

// ---------------------------------------------------------------- unpacking

/** Largest unpacked size accepted: more than an Amiga of the time could hold. */
const MAX_UNPACKED = 4 * 1024 * 1024;

/**
 * Unpack one packed file. The file is a row of big-endian 32-bit words read from the
 * end to the start: first the unpacked size, then the bits. The output is also filled
 * from its last byte to its first. Throws when the data is not a complete packed file.
 */
export function unpackPkd(src: Uint8Array): Uint8Array {
  if (src.length < 8 || src.length % 4 !== 0) {
    throw new Error('packed file: the length must be a multiple of 4, at least 8');
  }
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let at = src.length - 4;
  const size = view.getUint32(at);
  if (size === 0 || size > MAX_UNPACKED) throw new Error(`packed file: impossible size ${size}`);

  at -= 4;
  // The highest set bit of a word is an end mark. Every word but the first one read is
  // full, so its mark is a 33rd bit put in when the word is fetched.
  let word = view.getUint32(at);

  const bit = (): number => {
    const out = word & 1;
    word >>>= 1;
    if (word !== 0) return out;
    // `out` was the mark: fetch the next word and take its lowest bit.
    at -= 4;
    if (at < 0) throw new Error('packed file: out of data');
    const next = view.getUint32(at);
    word = ((next >>> 1) | 0x80000000) >>> 0;
    return next & 1;
  };
  const bits = (count: number): number => {
    let value = 0;
    for (let i = 0; i < count; i++) value = (value << 1) | bit();
    return value;
  };

  const out = new Uint8Array(size);
  let pos = size;
  const literal = (count: number): void => {
    if (count > pos) throw new Error('packed file: more bytes than the size says');
    for (let i = 0; i < count; i++) out[--pos] = bits(8);
  };
  const copy = (distance: number, count: number): void => {
    if (count > pos) throw new Error('packed file: more bytes than the size says');
    if (distance === 0 || pos - 1 + distance >= size) {
      throw new Error('packed file: copy from outside the output');
    }
    for (let i = 0; i < count; i++) {
      pos--;
      out[pos] = out[pos + distance];
    }
  };

  while (pos > 0) {
    if (bit() === 0) {
      if (bit() === 0) literal(bits(3) + 1);
      else copy(bits(8), 2);
      continue;
    }
    const kind = bits(2);
    if (kind === 0) copy(bits(9), 3);
    else if (kind === 1) copy(bits(10), 4);
    else if (kind === 2) {
      const count = bits(8) + 1;
      copy(bits(12), count);
    } else literal(bits(8) + 9);
  }
  // The program stops here without looking; every file of the games ends on its first word.
  if (at !== 0 || word !== 1) throw new Error('packed file: data left over');
  return out;
}

// --------------------------------------------------------------- file names

export type AgosNamingScheme = 'elvira' | 'waxworks';

const ZONE_DIGITS: Record<AgosNamingScheme, number> = { elvira: 2, waxworks: 3 };

/** Name of a zone's packed file: zone number, type digit, `.pkd`. */
export function pkdFilename(scheme: AgosNamingScheme, zone: number, type: number): string {
  return `${String(zone).padStart(ZONE_DIGITS[scheme], '0')}${type}.pkd`;
}

export interface AgosZoneFiles {
  zone: number;
  /** Scripts and palettes (packed). */
  type1?: string;
  /** Pictures (packed). */
  type2?: string;
  /** Third file, `.out`, not packed. */
  type3?: string;
}

/** Group a directory listing by zone, in zone order. Names keep their own spelling. */
export function discoverZones(files: string[], scheme: AgosNamingScheme): AgosZoneFiles[] {
  const pattern = new RegExp(`^(\\d{${ZONE_DIGITS[scheme]}})(?:([12])\\.pkd|(3)\\.out)$`, 'i');
  const zones = new Map<number, AgosZoneFiles>();
  for (const name of files) {
    const match = pattern.exec(name);
    if (!match) continue;
    const zone = Number(match[1]);
    let entry = zones.get(zone);
    if (!entry) zones.set(zone, (entry = { zone }));
    if (match[3]) entry.type3 = name;
    else if (match[2] === '1') entry.type1 = name;
    else entry.type2 = name;
  }
  return [...zones.values()].sort((a, b) => a.zone - b.zone);
}

// ----------------------------------------------------------------- palettes

export interface RGB {
  r: number;
  g: number;
  b: number;
}

const COLOURS_PER_BANK = 16;
const BANK_BYTES = COLOURS_PER_BANK * 2;

function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Start of the palettes (long at 4) and of what follows them (long at 8). */
function paletteArea(vga1: Uint8Array): { start: number; end: number } {
  if (vga1.length < 12) throw new Error('vga1: too short for its header');
  const view = dataView(vga1);
  const start = view.getUint32(4);
  const end = view.getUint32(8);
  if (start > end || end > vga1.length) throw new Error('vga1: palette area outside the file');
  return { start, end };
}

/** Number of palettes of 16 colours in an unpacked type-1 file. */
export function paletteBankCount(vga1: Uint8Array): number {
  const { start, end } = paletteArea(vga1);
  return Math.floor((end - start) / BANK_BYTES);
}

/**
 * Read `count` colours from the start of palette `bank`; fewer when the palettes end first.
 * The program doubles the stored word and hands it to the Amiga as 0RGB, 4 bits a level.
 */
export function loadPalette(vga1: Uint8Array, bank = 0, count = 32): RGB[] {
  const { start, end } = paletteArea(vga1);
  const view = dataView(vga1);
  const colours: RGB[] = [];
  for (let i = 0; i < count; i++) {
    const at = start + bank * BANK_BYTES + i * 2;
    if (at + 2 > end) break;
    const colour = view.getUint16(at) << 1;
    const level = (shift: number): number => ((colour >> shift) & 15) * 17;
    colours.push({ r: level(8), g: level(4), b: level(0) });
  }
  return colours;
}

// ----------------------------------------------------------------- pictures

export interface AnimTableEntry {
  index: number;
  /** Where the picture's data starts in the type-2 file. */
  offset: number;
  /** In pixels. */
  width: number;
  height: number;
  /** High byte of the height word; only its top bit is known to mean anything. */
  flags: number;
  compressed: boolean;
}

const ENTRY_BYTES = 8;

/**
 * Read the picture table of an unpacked type-2 file. The file does not say how long the
 * table is: it ends where the first picture begins. Empty entries are left out.
 * A few type-2 files hold one full screen in another layout and no table; an entry then
 * points outside the file and the result is empty.
 */
export function readAnimTable(vga2: Uint8Array): AnimTableEntry[] {
  const view = dataView(vga2);
  const entries: AnimTableEntry[] = [];
  let end = vga2.length;
  for (let index = 0; (index + 1) * ENTRY_BYTES <= end; index++) {
    const at = index * ENTRY_BYTES;
    const offset = view.getUint32(at);
    if (offset >= vga2.length) return [];
    const heightWord = view.getUint16(at + 4);
    const width = view.getUint16(at + 6);
    const height = heightWord & 0xff;
    if (offset === 0 || width === 0 || height === 0) continue;
    end = Math.min(end, offset);
    entries.push({
      index,
      offset,
      width,
      height,
      flags: heightWord >> 8,
      compressed: (heightWord & 0x8000) !== 0,
    });
  }
  return entries;
}

export interface DecodedImage {
  width: number;
  height: number;
  /** Row by row, 2 pixels a byte, left pixel in the high half. */
  packed: Uint8Array;
  rowStride: number;
}

const PLANES = 4;

/**
 * Bring a compressed picture into the layout of an uncompressed one: for every row, for
 * every 16 pixels, one word of each of the four bitplanes.
 */
function expandPlanes(src: Uint8Array, columns: number, height: number): Uint8Array {
  const out = new Uint8Array(columns * height * PLANES * 2);
  if (src.length < PLANES * 4) throw new Error('picture: out of data');
  const view = dataView(src);
  const total = columns * height;
  for (let plane = 0; plane < PLANES; plane++) {
    let at = view.getUint32(plane * 4);
    let done = 0;
    // Words run down a column of 16 pixels, then on to the next column.
    const put = (from: number): void => {
      if (from + 2 > src.length) throw new Error('picture: out of data');
      const column = Math.floor(done / height);
      const row = done % height;
      const to = ((row * columns + column) * PLANES + plane) * 2;
      out[to] = src[from];
      out[to + 1] = src[from + 1];
      done++;
    };
    while (done < total) {
      if (at >= src.length) throw new Error('picture: out of data');
      const control = src[at++];
      if (control < 0x80) {
        for (let n = control + 1; n > 0 && done < total; n--) put(at);
        at += 2;
      } else {
        for (let n = 0x100 - control; n > 0 && done < total; n--, at += 2) put(at);
      }
    }
  }
  return out;
}

/** Decode one picture; `src` starts at the entry's offset. The games only have 4 bitplanes. */
export function decodeImage(
  src: Uint8Array,
  width: number,
  height: number,
  compressed: boolean,
  colorDepth = 4,
): DecodedImage {
  if (colorDepth !== PLANES) throw new Error(`picture: ${colorDepth} bitplanes are not supported`);
  // The program works in columns of 16 pixels and drops a rest.
  const columns = width >> 4;
  const planar = compressed ? expandPlanes(src, columns, height) : src;
  const groups = columns * height;
  if (planar.length < groups * PLANES * 2) throw new Error('picture: out of data');
  const packed = new Uint8Array(groups * 8);
  for (let group = 0; group < groups; group++) {
    const from = group * PLANES * 2;
    for (let x = 0; x < 16; x++) {
      const byte = from + (x >> 3);
      const shift = 7 - (x & 7);
      let index = 0;
      for (let plane = 0; plane < PLANES; plane++) {
        index |= ((planar[byte + plane * 2] >> shift) & 1) << plane;
      }
      packed[group * 8 + (x >> 1)] |= x & 1 ? index : index << 4;
    }
  }
  return { width: columns * 16, height, packed, rowStride: columns * 8 };
}

/** One palette index a pixel. */
export function unpackIndices(img: DecodedImage): Uint8Array {
  const out = new Uint8Array(img.width * img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const pair = img.packed[y * img.rowStride + (x >> 1)];
      out[y * img.width + x] = x & 1 ? pair & 15 : pair >> 4;
    }
  }
  return out;
}

/** Palette indices to RGBA; an index without a colour shows as magenta. */
export function indicesToRGBA(indices: Uint8Array, palette: RGB[]): Uint8Array {
  const out = new Uint8Array(indices.length * 4);
  for (let i = 0; i < indices.length; i++) {
    const colour = palette[indices[i]] ?? { r: 255, g: 0, b: 255 };
    out.set([colour.r, colour.g, colour.b, 255], i * 4);
  }
  return out;
}

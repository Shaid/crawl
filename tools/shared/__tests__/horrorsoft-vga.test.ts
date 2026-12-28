import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeImage,
  discoverZones,
  indicesToRGBA,
  loadPalette,
  paletteBankCount,
  pkdFilename,
  readAnimTable,
  unpackIndices,
  unpackPkd,
  type AgosNamingScheme,
} from '../horrorsoft-vga.ts';

// ------------------------------------------------------- a packer of our own

type Command = { bytes: number[] } | { distance: number; count: number };

/** Bits in reading order for a list of commands (bytes in the order they are written). */
function commandBits(commands: Command[]): number[] {
  const out: number[] = [];
  const put = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) out.push((value >> i) & 1);
  };
  for (const c of commands) {
    if ('bytes' in c) {
      if (c.bytes.length <= 8) {
        put(0b00, 2);
        put(c.bytes.length - 1, 3);
      } else {
        put(0b111, 3);
        put(c.bytes.length - 9, 8);
      }
      for (const b of c.bytes) put(b, 8);
    } else if (c.count === 2 && c.distance < 0x100) {
      put(0b01, 2);
      put(c.distance, 8);
    } else if (c.count === 3 && c.distance < 0x200) {
      put(0b100, 3);
      put(c.distance, 9);
    } else if (c.count === 4 && c.distance < 0x400) {
      put(0b101, 3);
      put(c.distance, 10);
    } else {
      put(0b110, 3);
      put(c.count - 1, 8);
      put(c.distance, 12);
    }
  }
  return out;
}

/** Bits to a file: the first word read holds the odd bits and the end mark. */
function bitsToFile(bits: number[], size: number): Uint8Array {
  const words: number[] = [];
  let at = bits.length % 32;
  words.push(bits.slice(0, at).reduce((w, b, i) => w + b * 2 ** i, 2 ** at));
  for (; at < bits.length; at += 32) {
    words.push(bits.slice(at, at + 32).reduce((w, b, i) => w + b * 2 ** i, 0));
  }
  const file = new Uint8Array(words.length * 4 + 4);
  const view = new DataView(file.buffer);
  words.reverse().forEach((w, i) => view.setUint32(i * 4, w));
  view.setUint32(words.length * 4, size);
  return file;
}

/** Greedy packer, from the last byte to the first. */
function plan(data: Uint8Array): Command[] {
  const commands: Command[] = [];
  let pending: number[] = [];
  const flush = () => {
    if (pending.length) commands.push({ bytes: pending });
    pending = [];
  };
  let pos = data.length;
  while (pos > 0) {
    let best = { distance: 0, count: 1 };
    for (let d = 1; d < 4096 && pos - 1 + d < data.length; d++) {
      let n = 0;
      while (n < 256 && n < pos && data[pos - 1 - n] === data[pos - 1 - n + d]) n++;
      if (n > best.count && (n !== 2 || d < 0x100)) best = { distance: d, count: n };
    }
    if (best.count > 1) {
      flush();
      commands.push(best);
      pos -= best.count;
    } else {
      pending.push(data[--pos]);
      if (pending.length === 264) flush();
    }
  }
  flush();
  return commands;
}
const pack = (data: Uint8Array) => bitsToFile(commandBits(plan(data)), data.length);

function noise(length: number, values: number, seed = 1): Uint8Array {
  let state = seed;
  return Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 16) % values;
  });
}

describe('unpackPkd', () => {
  it('unpacks what our packer made', () => {
    for (const data of [
      Uint8Array.of(7),
      noise(8, 256),
      noise(9, 256),
      noise(700, 256),
      noise(3000, 2, 5),
      noise(6000, 4, 9),
      new Uint8Array(5000).fill(3),
    ]) {
      expect(unpackPkd(pack(data))).toEqual(data);
    }
  });

  it('runs every command, checked by hand', () => {
    const commands: Command[] = [
      { bytes: [9, 8, 7, 6] }, // written from the end
      { distance: 4, count: 2 },
      { distance: 1, count: 3 }, // overlapping: repeats one byte
      { distance: 9, count: 4 },
      { distance: 13, count: 5 },
      { bytes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
    ];
    const written = [9, 8, 7, 6, 9, 8, 8, 8, 8, 9, 8, 7, 6, 9, 8, 7, 6, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const file = bitsToFile(commandBits(commands), written.length);
    expect([...unpackPkd(file)].reverse()).toEqual(written);
  });

  it('reads from a part of a larger buffer', () => {
    const file = pack(noise(100, 5));
    const big = new Uint8Array(file.length + 7);
    big.set(file, 3);
    expect(unpackPkd(big.subarray(3, 3 + file.length))).toEqual(noise(100, 5));
  });

  it('refuses data that is not a packed file', () => {
    const file = pack(noise(400, 256));
    const wrongSize = (size: number) => {
      const f = file.slice();
      new DataView(f.buffer).setUint32(f.length - 4, size);
      return f;
    };
    expect(() => unpackPkd(new Uint8Array(0))).toThrow();
    expect(() => unpackPkd(new Uint8Array(64))).toThrow();
    expect(() => unpackPkd(file.subarray(1))).toThrow(/multiple of 4/);
    expect(() => unpackPkd(file.subarray(4))).toThrow(/out of data/);
    expect(() => unpackPkd(wrongSize(0xffffffff))).toThrow(/size/);
    expect(() => unpackPkd(wrongSize(399))).toThrow();
    expect(() => unpackPkd(wrongSize(500))).toThrow();
    const longer = new Uint8Array(file.length + 4);
    longer.set(file, 4);
    expect(() => unpackPkd(longer)).toThrow(/left over/);
    const outside = bitsToFile(commandBits([{ bytes: [1] }, { distance: 2, count: 3 }]), 4);
    expect(() => unpackPkd(outside)).toThrow(/outside/);
  });
});

describe('file names', () => {
  it('builds names', () => {
    expect(pkdFilename('elvira', 3, 1)).toBe('031.pkd');
    expect(pkdFilename('waxworks', 3, 2)).toBe('0032.pkd');
    expect(pkdFilename('waxworks', 120, 1)).toBe('1201.pkd');
  });
  it('groups a listing by zone', () => {
    const files = ['102.pkd', '101.pkd', '033.OUT', '031.PKD', '034.pkd', '033.pkd', '1tune', '0101.pkd'];
    expect(discoverZones(files, 'elvira')).toEqual([
      { zone: 3, type1: '031.PKD', type3: '033.OUT' },
      { zone: 10, type1: '101.pkd', type2: '102.pkd' },
    ]);
    expect(discoverZones(files, 'waxworks')).toEqual([{ zone: 10, type1: '0101.pkd' }]);
  });
});

describe('palettes', () => {
  // header, two palettes of 16 colours, then something else
  const vga1 = new Uint8Array(12 + 64 + 8).fill(0xff);
  const view = new DataView(vga1.buffer);
  view.setUint32(4, 12);
  view.setUint32(8, 12 + 64);
  for (let i = 0; i < 32; i++) view.setUint16(12 + i * 2, i);
  view.setUint16(12 + 32, 0x0725);
  view.setUint16(12 + 34, 0x0018);

  it('counts and reads them', () => {
    expect(paletteBankCount(vga1)).toBe(2);
    expect(loadPalette(vga1)).toHaveLength(32);
    expect(loadPalette(vga1, 0, 16)).toHaveLength(16);
    expect(loadPalette(vga1, 0)[3]).toEqual({ r: 0, g: 0, b: 6 * 17 });
    expect(loadPalette(vga1, 1)[0]).toEqual({ r: 14 * 17, g: 4 * 17, b: 10 * 17 });
  });
  it('doubles the word as a whole, as the program does', () => {
    expect(loadPalette(vga1, 1)[1]).toEqual({ r: 0, g: 3 * 17, b: 0 });
  });
  it('stops where the palettes end', () => {
    expect(loadPalette(vga1, 1)).toHaveLength(16);
    expect(loadPalette(vga1, 2)).toEqual([]);
  });
  it('refuses a header that points outside', () => {
    expect(() => paletteBankCount(vga1.subarray(0, 40))).toThrow();
    expect(() => paletteBankCount(new Uint8Array(4))).toThrow();
  });
});

describe('pictures', () => {
  const width = 32;
  const height = 5;
  const pixels = noise(width * height, 16, 3);
  /** One word of a plane: 16 pixels at (column, row). */
  const planeWord = (column: number, row: number, plane: number) => {
    let word = 0;
    for (let x = 0; x < 16; x++) {
      word = (word << 1) | ((pixels[row * width + column * 16 + x] >> plane) & 1);
    }
    return [word >> 8, word & 255];
  };
  const plain: number[] = [];
  for (let row = 0; row < height; row++)
    for (let column = 0; column < 2; column++)
      for (let plane = 0; plane < 4; plane++) plain.push(...planeWord(column, row, plane));

  // Compressed: planes 0 to 2 as plain words, runs crossing from one column to the next.
  const streams: number[][] = [];
  for (let plane = 0; plane < 4; plane++) {
    const words: number[][] = [];
    for (let column = 0; column < 2; column++)
      for (let row = 0; row < height; row++) words.push(planeWord(column, row, plane));
    streams.push([
      256 - 7, ...words.slice(0, 7).flat(),
      0, ...words[7],
      256 - 2, ...words.slice(8).flat(),
    ]);
  }
  const compress = (parts: number[][]) => {
    const head = new Uint8Array(16);
    let at = 16;
    parts.forEach((s, i) => {
      new DataView(head.buffer).setUint32(i * 4, at);
      at += s.length;
    });
    return Uint8Array.from([...head, ...parts.flat()]);
  };

  it('decodes a plain picture', () => {
    const image = decodeImage(Uint8Array.from(plain), width, height, false);
    expect(image).toMatchObject({ width, height, rowStride: 16 });
    expect(image.packed).toHaveLength(16 * height);
    expect(image.packed[0]).toBe((pixels[0] << 4) | pixels[1]);
    expect(unpackIndices(image)).toEqual(pixels);
  });
  it('decodes a compressed picture', () => {
    expect(unpackIndices(decodeImage(compress(streams), width, height, true))).toEqual(pixels);
  });
  it('repeats a word control + 1 times, down the columns', () => {
    // plane 0: 7 words set, 3 clear; plane 1 all set; planes 2 and 3 clear
    const image = decodeImage(
      compress([[6, 255, 255, 2, 0, 0], [9, 255, 255], [127, 0, 0], [127, 0, 0]]),
      width, height, true,
    );
    const indices = unpackIndices(image);
    for (let y = 0; y < height; y++) {
      expect(indices[y * width]).toBe(3);
      expect(indices[y * width + 16]).toBe(y < 2 ? 3 : 2);
    }
  });
  it('refuses short data and other depths', () => {
    expect(() => decodeImage(Uint8Array.from(plain.slice(1)), width, height, false)).toThrow();
    const packed = compress(streams);
    expect(() => decodeImage(packed.subarray(0, packed.length - 1), width, height, true)).toThrow();
    expect(() => decodeImage(new Uint8Array(8), width, height, true)).toThrow();
    expect(() => decodeImage(Uint8Array.from(plain), width, height, false, 5)).toThrow(/bitplanes/);
  });

  it('reads the picture table up to the first picture', () => {
    const vga2 = new Uint8Array(400).fill(0x11);
    const view = new DataView(vga2.buffer);
    const row = (i: number, offset: number, heightWord: number, w: number) => {
      view.setUint32(i * 8, offset);
      view.setUint16(i * 8 + 4, heightWord);
      view.setUint16(i * 8 + 6, w);
    };
    row(0, 0, 0, 0);
    row(1, 200, 0x8014, 48);
    row(2, 0, 0, 0);
    row(3, 32, 5, 16);
    expect(readAnimTable(vga2)).toEqual([
      { index: 1, offset: 200, width: 48, height: 20, flags: 0x80, compressed: true },
      { index: 3, offset: 32, width: 16, height: 5, flags: 0, compressed: false },
    ]);
    expect(readAnimTable(new Uint8Array(400).fill(0x11))).toEqual([]);
    expect(readAnimTable(new Uint8Array(0))).toEqual([]);
  });
  it('colours indices', () => {
    const rgba = indicesToRGBA(Uint8Array.of(1, 5), [{ r: 0, g: 0, b: 0 }, { r: 1, g: 2, b: 3 }]);
    expect([...rgba]).toEqual([1, 2, 3, 255, 255, 0, 255, 255]);
  });
});

// ------------------------------------------------- the user's files, if there

const games: { game: string; scheme: AgosNamingScheme; packed: number; pictures: number }[] = [
  { game: 'elvira', scheme: 'elvira', packed: 137, pictures: 1655 },
  { game: 'elvira2', scheme: 'elvira', packed: 210, pictures: 3272 },
  { game: 'waxworks', scheme: 'waxworks', packed: 310, pictures: 4377 },
];
for (const { game, scheme, packed, pictures } of games) {
  const dir = resolve(import.meta.dirname, '../../../data', game, 'amiga/data');
  describe.skipIf(!existsSync(dir))(`the user's ${game} files`, () => {
    it('unpack, and every picture decodes', { timeout: 60_000 }, () => {
      const read = (name: string) => new Uint8Array(readFileSync(join(dir, name)));
      const names = readdirSync(dir).sort();
      const unpacked = new Map<string, Uint8Array>();
      for (const name of names) {
        if (/(\.pkd|tune)$/i.test(name)) unpacked.set(name, unpackPkd(read(name)));
        if (name !== 'gameamiga') continue;
        if (game === 'waxworks') unpacked.set(name, unpackPkd(read(name)));
        else expect(() => unpackPkd(read(name))).toThrow();
      }
      expect(unpacked.size).toBe(packed);
      let count = 0;
      for (const zone of discoverZones(names, scheme)) {
        expect(zone.type1).toBe(pkdFilename(scheme, zone.zone, 1));
        const vga1 = unpacked.get(zone.type1!)!;
        // the header's second word is the number of palettes
        expect(paletteBankCount(vga1)).toBe((vga1[2] << 8) | vga1[3]);
        if (!zone.type2) continue;
        const vga2 = unpacked.get(zone.type2)!;
        for (const entry of readAnimTable(vga2)) {
          const { offset, width, height, compressed } = entry;
          expect(decodeImage(vga2.subarray(offset), width, height, compressed).width).toBe(width);
          count++;
        }
      }
      expect(count).toBe(pictures);
    });
  });
}

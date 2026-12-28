import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BARDSTALE_PICTURE_HEIGHT, BARDSTALE_PICTURE_WIDTH, BardstaleHuffmanDecoder, decodeBardstaleRLE, loadBard12Picture,
  loadBard3Picture, unpackBard3,
} from '../bardstale-pictures.js';

// ── A small packer for made-up data ──

const long = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex').slice(0, 24);

type Tree = { weight: number; value?: number; sides?: [Tree, Tree] };

/** Tree and codes as one bit string; `filler` is the bit between a branch's two sides, which must not matter. */
function packBits(data: Uint8Array, filler = '1'): string {
  const weights = new Map<number, number>();
  for (const v of data) weights.set(v, (weights.get(v) ?? 0) + 1);
  const pool: Tree[] = [...weights].map(([value, weight]) => ({ value, weight }));
  while (pool.length > 1) {
    pool.sort((a, b) => a.weight - b.weight);
    const [a, b] = pool.splice(0, 2);
    pool.push({ weight: a.weight + b.weight, sides: [a, b] });
  }
  const codes = new Map<number, string>();
  const write = (t: Tree, code: string): string => {
    if (t.sides) return `0${write(t.sides[0], code + '0')}${filler}${write(t.sides[1], code + '1')}`;
    codes.set(t.value!, code);
    return `1${t.value!.toString(2).padStart(8, '0')}`;
  };
  return write(pool[0], '') + Array.from(data, (v) => codes.get(v)!).join('');
}

function toBytes(bits: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).padEnd(8, '0'), 2));
  return out;
}

function packRuns(data: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < data.length;) {
    let same = 1;
    while (same < 127 && i + same < data.length && data[i + same] === data[i]) same++;
    if (same > 2) {
      out.push(same, data[i]);
      i += same;
    } else {
      const n = Math.min(5, data.length - i);
      out.push(0x80 | n, ...data.subarray(i, i + n));
      i += n;
    }
  }
  return [...out, 0];
}

function packFile(blocks: { size: number; bits: string }[]): Uint8Array {
  const table: number[] = [];
  const body: number[] = [];
  for (const b of blocks) {
    table.push(...long(blocks.length * 4 + body.length));
    body.push(...long(b.size), ...long(0x12345678), ...toBytes(b.bits));
  }
  return Uint8Array.from([...table, ...body]);
}

const PLANE = (BARDSTALE_PICTURE_WIDTH / 8) * BARDSTALE_PICTURE_HEIGHT;
const palette = Array.from({ length: 16 }, (_, i) => (i * 0x123) & 0xfff);
const paletteBytes = palette.flatMap((w) => [w >> 8, w & 255]);
const picture = Uint8Array.from({ length: PLANE * 4 }, (_, i) => (i % 400 < 150 ? 0xaa : (i * 7 + (i >> 5)) & 255));

/** Planes to BT2's stored form: rows as differences, then 8 pixels a long, the leftmost lowest. */
function mixBard2(planes: Uint8Array): Uint8Array {
  const out = new Uint8Array(planes.length);
  for (let i = 0; i < PLANE; i++) {
    let v = 0n;
    for (let plane = 0; plane < 4; plane++) {
      const at = plane * PLANE + i;
      const row = planes[at] ^ (i >= 14 ? planes[at - 14] : 0);
      for (let x = 0; x < 8; x++) if (row & (0x80 >> x)) v |= 1n << BigInt(x * 4 + plane);
    }
    out.set(long(Number(v)), i * 4);
  }
  return out;
}

/** The made-up bytes the game's unpacker was given in the emulator. */
function madeUpBytes(seed: number, n: number): Uint8Array {
  let x = BigInt(seed);
  return Uint8Array.from({ length: n }, () => {
    x = (x * 1103515245n + 12345n) & 0x7fffffffn;
    return Number((x >> 16n) & 255n);
  });
}

describe("Bard's Tale pictures, made-up data", () => {
  it('reads a stored tree and goes on in the same bit stream', () => {
    const data = Uint8Array.from({ length: 500 }, (_, i) => (i * i) % 23);
    for (const filler of ['0', '1']) {
      const bytes = Uint8Array.from([9, 9, 9, ...toBytes(packBits(data, filler))]);
      const at = { v: 3 };
      const d = new BardstaleHuffmanDecoder(bytes, at);
      expect([...d.decode(33), ...d.decode(0), ...d.decode(467)]).toEqual([...data]);
      expect(at.v).toBe(bytes.length);
      expect(() => d.decode(100)).toThrow(/ends early/);
    }
  });

  it('reads a tree that is one leaf, and refuses one without an end', () => {
    expect([...new BardstaleHuffmanDecoder(Uint8Array.from(toBytes('101000001')), { v: 0 }).decode(3)]).toEqual([65, 65, 65]);
    expect(() => new BardstaleHuffmanDecoder(new Uint8Array(1000), { v: 0 })).toThrow(/too many nodes/);
  });

  it('undoes run lengths up to the end mark', () => {
    const at = { v: 1 };
    expect([...decodeBardstaleRLE(Uint8Array.of(7, 3, 9, 0x82, 1, 2, 0x80, 0, 55), at)]).toEqual([9, 9, 9, 1, 2]);
    expect(at.v).toBe(8);
    expect(() => decodeBardstaleRLE(Uint8Array.of(3, 9), { v: 0 })).toThrow(/end mark/);
  });

  it('loads a BT1 and a BT2 picture', () => {
    const one = Uint8Array.from([...paletteBytes, ...packRuns(picture), 1, 2, 3, 4]);
    const two = Uint8Array.from([...paletteBytes, ...mixBard2(picture), 0, 0]);
    for (const [version, data] of [[1, one], [2, two]] as const) {
      const file = packFile([{ size: 1, bits: '110000000' }, { size: data.length, bits: packBits(data) }]);
      const p = loadBard12Picture(file, 1, version);
      expect(p.paletteWords).toEqual(palette);
      expect(Buffer.from(p.basePicture).equals(Buffer.from(picture))).toBe(true);
      expect(() => loadBard12Picture(file, 0, version)).toThrow(/empty entry/);
      expect(() => loadBard12Picture(file, 2, version)).toThrow(/no picture/);
      expect(() => loadBard12Picture(file.subarray(0, 2000), 1, version)).toThrow();
    }
  });

  // [seed, bytes in, bytes out, hash of what bard3's own routine wrote under Unicorn]
  it.each([
    [2, 3000, 100, '5ae2c83c26651b902f3806f6'],
    [3, 8000, 5000, '6d756cbc9b02d3aa15587a87'],
    [4, 20000, 19712, '1b4a8e6483831bac4489efc0'],
    [5, 30000, 19712, '41b547baeabf870af3dbcd48'],
    [6, 120000, 230000, 'b43afec266941c726ee4f62d'],
  ])("unpacks made-up bytes as bard3 does (seed %i)", (seed, n, size, hash) => {
    expect(sha(unpackBard3(madeUpBytes(seed, n), 0, size))).toBe(hash);
  });

  it('refuses more codes than the program can count', () => {
    expect(() => unpackBard3(madeUpBytes(6, 120000), 0, 400000)).toThrow(/more codes/);
  });

  it('refuses a BT3 stream that ends early and a program without the tables', () => {
    expect(() => unpackBard3(new Uint8Array(10), 0, 5000)).toThrow(/ends early/);
    const allPic = Uint8Array.from([...long(8), ...long(30008), ...long(19712), ...madeUpBytes(5, 30000)]);
    expect(() => loadBard3Picture(allPic, new Uint8Array(100), 0)).toThrow(/bard3/);
    expect(() => loadBard3Picture(allPic, new Uint8Array(100), 1)).toThrow(/no picture/);
  });
});

const root = resolve(__dirname, '../../../data/_unexplored_');
const bt1 = resolve(root, 'BardsTaleNTSC/data/bards_data/pics');
const bt2 = resolve(root, 'BardsTale2/data/bards_data/pics');
const bt3 = resolve(root, 'BardsTale3/data/all.pic');
const exe3 = resolve(root, 'BardsTale3/data/bard3');
const read = (f: string): Uint8Array => new Uint8Array(readFileSync(f));

/** One hash over all pictures and palettes; the numbers of the entries that cannot be read. */
function digest(count: number, load: (i: number) => { pixels: Uint8Array; paletteWords: number[] }): [string, number[]] {
  const h = createHash('sha256');
  const bad: number[] = [];
  for (let i = 0; i < count; i++) {
    try {
      const p = load(i);
      h.update(p.pixels).update(JSON.stringify(p.paletteWords));
    } catch {
      bad.push(i);
    }
  }
  return [h.digest('hex').slice(0, 24), bad];
}

const bard12 = (file: string, version: 1 | 2) => {
  const dump = read(file);
  return (i: number) => {
    const p = loadBard12Picture(dump, i, version);
    return { pixels: p.basePicture, paletteWords: p.paletteWords };
  };
};

// The hashes were taken once every picture had been found equal to what the games' own loaders leave in memory.
describe("Bard's Tale pictures, the user's files", () => {
  it.skipIf(!existsSync(bt1))('BT1: 55 pictures', () => {
    expect(digest(55, bard12(bt1, 1))).toEqual(['304259a6f1c9b9e35525ce40', []]);
  });
  it.skipIf(!existsSync(bt2))('BT2: 61 pictures and three empty entries', () => {
    expect(digest(64, bard12(bt2, 2))).toEqual(['da8ddc4abaeaca2030f64865', [25, 30, 52]]);
  });
  it.skipIf(!existsSync(bt3) || !existsSync(exe3))('BT3: 85 pictures of four frames', () => {
    const all = read(bt3);
    const exe = read(exe3);
    const load = (i: number) => {
      const p = loadBard3Picture(all, exe, i);
      return { pixels: p.subFrames, paletteWords: p.paletteWords };
    };
    expect(digest(85, load)).toEqual(['fb6e2455083c9fff7bb6060f', []]);
  });
});

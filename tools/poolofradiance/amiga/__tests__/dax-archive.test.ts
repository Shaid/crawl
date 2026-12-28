import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeDaxFile, decompressDaxEntry, readDaxDirectory } from '../dax-archive.ts';

type Step = { put: number[] } | { copy: number; offset: number };

/** a small packer for made-up data: the bits in the order the unpacker reads them */
export function pack(size: number, steps: Step[]): Uint8Array {
  const bits: number[] = [];
  const number = (x: number, n: number) => { while (n--) bits.push((x >> n) & 1); };
  for (const s of steps) {
    if ('put' in s) {
      const n = s.put.length;
      if (n <= 8) { bits.push(0, 0); number(n - 1, 3); } else { bits.push(1, 1, 1); number(n - 9, 8); }
      for (const b of s.put) number(b, 8);
    } else if (s.copy === 2) { bits.push(0, 1); number(s.offset, 8); }
    else if (s.copy === 3) { bits.push(1, 0, 0); number(s.offset, 9); }
    else if (s.copy === 4) { bits.push(1, 0, 1); number(s.offset, 10); }
    else { bits.push(1, 1, 0); number(s.copy - 1, 8); number(s.offset, 12); }
  }
  // the first long read holds the remainder and the end mark, the others 32 bits
  const head = bits.length % 32;
  const long = (from: number, n: number) => {
    let x = 0;
    for (let i = 0; i < n; i++) if (bits[from + i]) x += 2 ** i;
    return x;
  };
  const longs = [long(0, head) + 2 ** head];
  for (let at = head; at < bits.length; at += 32) longs.push(long(at, 32));
  const check = longs.reduce((a, b) => (a ^ b) >>> 0, 0);
  const all = [...longs.reverse(), check, size];
  const out = new Uint8Array(all.length * 4);
  all.forEach((x, i) => new DataView(out.buffer).setUint32(i * 4, x));
  return out;
}

/** what the steps mean, worked out without the bit stream */
function meaning(size: number, steps: Step[]): Uint8Array {
  const back: number[] = [];
  for (const s of steps) {
    if ('put' in s) back.push(...s.put);
    else for (let i = 0; i < s.copy; i++) back.push(back[back.length - s.offset]);
  }
  expect(back.length).toBe(size);
  return Uint8Array.from(back.reverse());
}

function archive(blocks: { id: number; packed: Uint8Array; size: number }[]): Uint8Array {
  const head = new Uint8Array(2 + 10 * blocks.length);
  const v = new DataView(head.buffer);
  v.setUint16(0, 10 * blocks.length);
  let at = 0;
  blocks.forEach((b, i) => {
    v.setUint16(2 + 10 * i, b.id);
    v.setUint32(4 + 10 * i, at);
    v.setUint16(8 + 10 * i, b.packed.length);
    v.setUint16(10 + 10 * i, b.size);
    at += b.packed.length;
  });
  return Uint8Array.from([...head, ...blocks.flatMap((b) => [...b.packed])]);
}

/** made-up steps from a seed, every kind of step among them */
export function madeUp(seed: number): { size: number; steps: Step[] } {
  let x = seed * 2654435761 >>> 0;
  const rnd = (n: number) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return Math.floor((x / 2 ** 32) * n); };
  const steps: Step[] = [{ put: Array.from({ length: 1 + rnd(8) }, () => rnd(256)) }];
  let size = (steps[0] as { put: number[] }).put.length;
  for (let i = 0; i < 1 + rnd(60); i++) {
    const kind = rnd(6);
    let s: Step;
    if (kind === 0) s = { put: Array.from({ length: 1 + rnd(8) }, () => rnd(256)) };
    else if (kind === 1) s = { put: Array.from({ length: 9 + rnd(256) }, () => rnd(256)) };
    else {
      const [copy, bits] = kind === 2 ? [2, 8] : kind === 3 ? [3, 9] : kind === 4 ? [4, 10] : [1 + 4 + rnd(252), 12];
      s = { copy, offset: 1 + rnd(Math.min(size, 2 ** bits - 1)) };
    }
    steps.push(s);
    size += 'put' in s ? s.put.length : s.copy;
  }
  return { size, steps };
}

describe('dax archive', () => {
  it('unpacks made-up blocks with every kind of step', () => {
    const cases = Array.from({ length: 200 }, (_, i) => madeUp(i + 1));
    const file = archive(cases.map((c, i) => ({ id: 3 * i + 1, packed: pack(c.size, c.steps), size: c.size })));
    const got = decodeDaxFile(file);
    expect(readDaxDirectory(file).headerSize).toBe(2000);
    cases.forEach((c, i) => {
      expect(got[i].entry.indexID).toBe(3 * i + 1);
      expect(got[i].data).toEqual(meaning(c.size, c.steps));
    });
  });

  it('refuses a flipped bit, a wrong size and cut data', () => {
    const c = madeUp(7);
    const packed = pack(c.size, c.steps);
    const file = (p: Uint8Array, size = c.size) => archive([{ id: 1, packed: p, size }]);
    const one = (f: Uint8Array) => decompressDaxEntry(f, readDaxDirectory(f).entries[0]);
    expect(() => one(file(packed))).not.toThrow();
    for (let i = 0; i < packed.length - 4; i++) {
      const bad = packed.slice();
      bad[i] ^= 0x10;
      expect(() => one(file(bad))).toThrow();
    }
    expect(() => one(file(packed, c.size + 1))).toThrow(/directory says/);
    expect(() => one(file(packed.slice(4)))).toThrow();
    expect(() => one(file(packed).slice(0, -1))).toThrow(/past the file/);
    expect(() => readDaxDirectory(Uint8Array.of(0, 11, 0))).toThrow();
  });

  const dir = 'data/poolofradiance/amiga';
  it.skipIf(!existsSync(dir))("unpacks every entry of the user's files", () => {
    let n = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.dax'))) {
      const file = new Uint8Array(readFileSync(`${dir}/${f}`));
      let next = 0;
      for (const { entry, data } of decodeDaxFile(file)) {
        expect(data.length).toBe(entry.decompressedLength);
        expect(entry.dataOffset).toBe(next);
        next += entry.compressedLength;
        n++;
      }
      expect(readDaxDirectory(file).headerSize + 2 + next).toBe(file.length);
    }
    expect(n).toBeGreaterThan(0);
  });
});

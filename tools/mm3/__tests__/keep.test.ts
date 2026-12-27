/** What is written of a map when it is left, against the program's routine on made-up state (rules_oracle/rules25.py). */
import { describe, expect, it } from 'vitest';
import { ImageMem } from '../image-mem';
import { keepMap } from '../keep';
import { g } from '../rules-mem';
import { load } from './vectors';

interface V { pokes: [number, string][]; events: string; loaded: boolean; bin: string; written: [string, string][] }
const EVENTS = 0x334e;
const b = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const s64 = (x: Uint8Array) => Buffer.from(x).toString('base64');
const two = (n: number) => String(n).padStart(2, '0');

describe('mm3 map keeping', () => {
  const vectors = load('keep') as V[];
  const run = (v: V, change?: (m: ImageMem) => void) => {
    const m = new ImageMem();
    for (const [at, data] of v.pokes) b(data).forEach((x, i) => m.w8(g(at) + i, x));
    b(v.events).forEach((x, i) => m.w8(g(EVENTS) + i, x));
    m.w32(g(0xcb6), v.loaded ? g(EVENTS) : 0);
    change?.(m);
    const out: [string, string][] = [];
    keepMap(m, {
      events: (map, x) => out.push([`maze${two(map)}.evt`, s64(x)]),
      block: (id, x) => out.push([`maze${two(id)}.dat`, s64(x)]),
      placement: () => b(v.bin),
      setPlacement: (map, x) => out.push([`maze${two(map)}.bin`, s64(x)]),
    });
    return out;
  };
  const differing = (change?: (m: ImageMem) => void) => vectors.filter(v => JSON.stringify(run(v, change)) !== JSON.stringify(v.written)).length;
  const wrote = vectors.filter(v => v.written.length).length;

  it('writes the same files with the same bytes', () => {
    expect(wrote).toBeGreaterThan(50);
    expect(differing()).toBe(0);
  });
  it('can fail', () => {
    expect(differing(m => m.w8(g(0xf42) + 1, m.r8(g(0xf42) + 1) ^ 1))).toBeGreaterThan(wrote / 3);
    expect(differing(m => m.w8(g(-0xde), m.r8(g(-0xde)) ^ 1))).toBeGreaterThan(wrote / 2);
  });
});

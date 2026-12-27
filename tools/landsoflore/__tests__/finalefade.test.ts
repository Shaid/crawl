/** The closing program's palette routines and cross fade against the program (`rules_oracle/finalefade.py`). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PageWsa } from '../finale-anim';
import { blendPage, fade, fadeRate, fadeStep } from '../finale-fade';

const path = join(__dirname, '../rules_oracle/vectors/finalefade.json.gz');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
interface Vectors {
  rate: { cur: string; to: string; ticks: number; time: number; step: number }[];
  step: { cur: string; to: string; delta: number; changed: number; after: string }[];
  fade: { cur: string; to: string; ticks: number; took: number; after: string }[];
  blend: { seed: number; digest: string }[];
  anims: { file: string; seed: number; x: number; y: number; steps: [number, string][] }[];
}

/** the bytes the harness makes from a seed */
function lcg(seed: number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; out[i] = x >>> 24; }
  return out;
}

describe.skipIf(!existsSync(path))('Lands of Lore closing program: fades', () => {
  const v = () => JSON.parse(gunzipSync(readFileSync(path)).toString()) as Vectors;
  const took = (c: Uint8Array, to: Uint8Array, ticks: number) => { let n = 0; for (const w of fade(c, to, ticks)) n += w; return n; };

  it('the rate, a step, a whole fade and the blender', () => {
    const { rate, step, fade: whole, blend } = v();
    expect([rate.length, step.length, blend.length]).toEqual([150, 150, 20]);
    expect(whole.length).toBeGreaterThan(50);
    for (const r of rate) expect(fadeRate(hex(r.cur), hex(r.to), r.ticks)).toEqual({ time: r.time, step: r.step });
    for (const s of step) {
      const c = hex(s.cur);
      expect(fadeStep(c, hex(s.to), s.delta)).toBe(s.changed !== 0);
      expect(Buffer.from(c).toString('hex')).toBe(s.after);
    }
    for (const f of whole) {
      const c = hex(f.cur);
      expect(took(c, hex(f.to), f.ticks), `ticks ${f.ticks}`).toBe(f.took);
      expect(Buffer.from(c).toString('hex')).toBe(f.after);
    }
    for (const b of blend) {
      const page = lcg(b.seed + 1000, 64000);
      blendPage(lcg(b.seed, 64000), page, lcg(b.seed + 2000, 65536));
      expect(createHash('sha256').update(page).digest('hex')).toBe(b.digest);
    }
  }, 120000);

  it('null control: a changed expectation fails', () => {
    const { step, fade: whole, blend } = v();
    // the expected side moved by one
    const passes = step.filter(s => { const after = hex(s.after); after[0] = after[0]! ^ 1; const c = hex(s.cur); fadeStep(c, hex(s.to), s.delta); return Buffer.from(c).equals(Buffer.from(after)); });
    expect(passes.length).toBe(0);
    expect(whole.filter(f => took(hex(f.cur), hex(f.to), f.ticks) === f.took + 1).length).toBe(0);
    const b = blend[0]!, page = lcg(b.seed + 1000, 64000);
    blendPage(page.slice(), lcg(b.seed, 64000), lcg(b.seed + 2000, 65536));
    expect(createHash('sha256').update(page).digest('hex')).not.toBe(b.digest);
  });

  /** the first frame of a case whose page differs, or -1 */
  const walk = (a: Vectors['anims'][number], off = 0) => {
    const w = new PageWsa(hex(a.file)), page = lcg(a.seed, 64000);
    for (let i = 0; i < a.steps.length; i++) {
      const [n, digest] = a.steps[i]!;
      w.frame(page, n, a.x + off, a.y);
      if (createHash('sha1').update(page).digest('hex').slice(0, 16) !== digest) return i;
    }
    return -1;
  };

  it('animations on the page: made-up files through the program\'s open and frame routines', () => {
    const { anims } = v();
    expect(anims.length).toBeGreaterThan(90);
    expect(anims.map((a, i) => [i, walk(a)]).filter(([, at]) => at! >= 0)).toEqual([]);
    // null control: one pixel to the side
    expect(anims.filter(a => walk(a, 1) < 0).length).toBeLessThan(anims.length / 10);
  }, 120000);
});

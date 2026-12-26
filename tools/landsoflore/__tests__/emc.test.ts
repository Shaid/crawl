/** `emc.ts` against the program's interpreter on made-up scripts (`rules_oracle/oracle.py`, group `emc`). */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { EmcState, EMC } from '../emc.ts';

interface Vec { fn: number; code: string; order: number[]; i: [string, number, string][]; c: [string, []][]; x?: number[]; steps: number; ip: number; s: string }
const vectors: Vec[] = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/emc.json.gz'))).toString());
const hex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16));

function run(v: Vec, twist?: (s: EmcState) => void): string {
  const s = new EmcState({ code: hex(v.code), order: v.order, text: new Uint8Array(0) });
  const poke = (off: number) => {
    const p = v.i.find(x => x[1] === off)!;
    const b = hex(p[2]);
    for (let i = 0; i + 1 < b.length; i += 2) s.set(off + i, b[i]! | (b[i + 1]! << 8));
  };
  poke(0);
  s.reset();
  s.start(v.fn);
  poke(0x0e);
  twist?.(s);
  const calls: string[] = [];
  let steps = 0, live = true;
  try {
    while (live && steps < 300) {
      live = s.step(n => { calls.push(`n${n}`); return v.x?.[calls.length - 1] ?? 0; });
      steps++;
    }
  } catch (e) { return String(e); }
  if (steps !== v.steps) return `steps ${steps} for ${v.steps}`;
  if (s.ip !== v.ip) return `position ${s.ip} for ${v.ip}`;
  if (calls.join() !== v.c.map(c => c[0]).join()) return 'native calls';
  const want = hex(v.s);
  for (let off = EMC.result; off < EMC.size; off += 2) {
    const w = want[off - 8]! | (want[off - 7]! << 8);
    if (s.get(off) !== w) return `record +${off.toString(16)}: ${s.get(off)} for ${w}`;
  }
  return '';
}

describe('the script interpreter against the program', () => {
  it('runs made-up scripts alike', () => {
    expect(vectors.length).toBeGreaterThan(400);
    const bad = vectors.map((v, i) => [i, run(v)] as const).filter(x => x[1]);
    expect(bad.slice(0, 5)).toEqual([]);
  });
  it('the vectors run far enough to mean something', () => {
    expect(vectors.reduce((n, v) => n + v.steps, 0)).toBeGreaterThan(10000);
    expect(vectors.filter(v => v.c.length > 0).length).toBeGreaterThan(150);
    expect(vectors.filter(v => v.ip < 0).length).toBeGreaterThan(50);
  });
  it('fails on a wrong machine (null control)', () => {
    const wrong = vectors.filter(v => run(v, s => { s.pop = () => 0; })).length;
    expect(wrong).toBeGreaterThan(200);
  });
});

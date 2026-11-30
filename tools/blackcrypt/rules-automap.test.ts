import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { revealAround, revealWalls } from './rules-automap';

// Harness: rules_oracle/vectors_automap.json.gz (make_vectors_automap.py: the real RevealAroundParty +0x382A and RevealWalls +0x369E, the step +0x2B4 running for real). game-rules 22.
const here = dirname(fileURLToPath(import.meta.url));
const gen = resolve(here, 'rules_oracle/generated/vectors_automap.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_automap.json.gz'))).toString());
const build = (pokes: [string, number, number][]) => {
  const a = new A4Mem();
  for (const [k, o, v] of pokes) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
const diffOf = (before: A4Mem, after: A4Mem) => {
  const out: Record<string, number> = {};
  for (const [o, v] of after.m) if (before.b(o) !== v) out[String(o)] = v;
  return out;
};

describe('the auto-map reveal vs the real 68k', () => {
  it('RevealAroundParty +0x382A: the complete image diff, every case', () => {
    let changed = 0; const tiles = new Set<number>();
    for (const c of V.reveal) {
      const a = build(c.pokes), b = build(c.pokes);
      revealAround(a);
      const d = diffOf(b, a);
      expect(d).toEqual(c.out);
      if (Object.keys(d).length) changed++;
      for (const k of Object.keys(d)) { const rel = +k + 0x37ca; if (rel >= 0 && rel < 0x4000) { const o = +k - (rel & 3); tiles.add((((a.w(o) << 16) | a.w(o + 2)) >>> 20) & 0xff); } }
    }
    expect(changed).toBeGreaterThan(V.reveal.length / 2);
    // every tile the routine can write was written by the real one in this set
    expect([...tiles].sort((p, q) => p - q)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xa, 0xb, 0xc, 0xd, 0xe, 0xf, 0x10, 0x15, 0x16, 0x17]);
  });
  it('RevealWalls +0x369E(x, y): the complete image diff, every case', () => {
    let changed = 0;
    for (const c of V.walls) {
      const a = build(c.pokes), b = build(c.pokes);
      revealWalls(a, c.x, c.y);
      const d = diffOf(b, a);
      expect(d).toEqual(c.out);
      if (Object.keys(d).length) changed++;
    }
    expect(changed).toBeGreaterThan(0);
  });
  it('null controls: a reveal that ignores the chain, or Wizard Sight, or the dark bit, fails the vectors', () => {
    const fails = (f: (a: A4Mem) => void) => V.reveal.some((c: any) => { const a = build(c.pokes), b = build(c.pokes); f(a); return JSON.stringify(diffOf(b, a)) !== JSON.stringify(c.out); });
    // a reveal with Wizard Sight forced on
    expect(fails(a => { a.setW(0x1e2a, 1); revealAround(a); a.setW(0x1e2a, 0); })).toBe(true);
    // plain floor everywhere it writes (no chain, no terrain)
    expect(fails(a => {
      if (!a.w(0x1e2a)) return;
      const px = a.w(0x1742), py = a.w(0x1740);
      for (const [x, y] of [[px, py + 1], [px + 1, py], [px, py - 1], [px - 1, py], [px, py]]) { const o = -0x37ca + (y << 8) + (x << 2), v = ((a.w(o) << 16) | a.w(o + 2)) >>> 0; const n = ((v & 0xf00fffff) | 0x00f00000) >>> 0; a.setW(o, n >>> 16); a.setW(o + 2, n & 0xffff); }
    })).toBe(true);
  });
});

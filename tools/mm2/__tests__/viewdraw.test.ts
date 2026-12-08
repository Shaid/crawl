/**
 * Inventory phase M5: the view redraw CODE+0x53A0 (`tools/mm2/viewdraw.ts`) and M CODE+0x223A with the full redraw (`tools/mm2/automap.ts`) as TypeScript ports
 * against the routines recorded whole in Unicorn: rules18 `view3d` (random view cells), rules23 `viewmap` (view cells from the game's own refresh over synthetic
 * maps), rules23 `viewsweep` (every square, facing and light of the user's 60 screens; generated/ only), rules17 `expmkey` and rules23 `expmap` (marked
 * squares). Strict reads, the write set, host calls (blits with the whole frame, the night sky's pixels), the pictures, D0. Null controls: the direction mask the
 * composers read changed; M's first key changed.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { load } from './vectors';
import { viewAgrees } from './viewvec';
import { haveExe } from './xpvec';
import { unruns } from './picvec';

const A4 = 0x167ffe;
const MASKS = [0x03, 0x0c, 0x30, 0xc0];
/** null control: the direction mask A4-21976 (what CODE+0x2900 and CODE+0x9544 sort the view cells by) turned to the next facing's */
const turned = (v: any) => {
  const init = unruns(v.init), k = String(A4 - 21976);
  if (!(k in init)) return null;
  const i = MASKS.indexOf(init[k]);
  init[k] = MASKS[(i + 1) & 3];
  return { ...v, init };
};

describe('inventory M5: the view redraw port equals CODE+0x53A0', () => {
  for (const u of ['view3d', 'viewmap']) {
    it(`${u}: every vector${haveExe ? ' (pictures included)' : ''}`, () => {
      const V = load(u);
      expect(V.length).toBeGreaterThan(30);
      const bad = V.map((v, i) => [i, viewAgrees(v, u)] as const).filter(([, e]) => e !== null);
      expect(bad.slice(0, 3)).toEqual([]);
    });
    it(`${u}: null control (the direction mask turned)`, () => {
      const V = load(u).filter(v => v.blits.length > 2);
      let n = 0, broke = 0;
      for (const v of V) { const w = turned(v); if (!w || !MASKS.includes(unruns(v.init)[String(A4 - 21976)])) continue; n++; if (viewAgrees(w, u) !== null) broke++; }
      expect(n).toBeGreaterThan(10);
      expect(broke).toBeGreaterThan(n * 0.5);   // 55 % (view3d) and 92 % (viewmap) at the time of writing
    });
  }
  it('the night sky: stars drawn through WritePixel (CODE+0x2584A) are in the vectors and the port draws them', () => {
    const V = load('viewmap');
    expect(V.filter(v => v.calls.some((c: [string]) => c[0] === 'pixel')).length).toBeGreaterThan(5);
  });

  // the user's maps: every square, facing, light of the 60 screens (generated/ only; `MM2_SWEEP=all` checks every vector, else every 7th)
  const SW = resolve(__dirname, '../rules_oracle/generated/viewsweep');
  it.skipIf(!existsSync(SW))('viewsweep: the user\'s 60 screens', () => {
    const all = process.env.MM2_SWEEP === 'all';
    let n = 0; const bad: string[] = [];
    for (const f of readdirSync(SW).filter(f => f.endsWith('.json')).sort()) {
      const V = JSON.parse(readFileSync(resolve(SW, f), 'utf8'));
      V.forEach((v: any, i: number) => { if (!all && i % 7) return; n++; const e = viewAgrees(v, 'viewsweep'); if (e && bad.length < 3) bad.push(`${f} #${i} ${JSON.stringify(v.sq)}: ${e}`); });
    }
    expect(bad).toEqual([]);
    expect(n).toBeGreaterThan(1000);
  }, 900_000);
});

describe('inventory M5: M CODE+0x223A port (automap.ts)', () => {
  for (const u of ['expmkey', 'expmap']) {
    it(`${u}: every vector${haveExe ? ' (pictures included)' : ''}`, () => {
      const V = load(u);
      expect(V.length).toBeGreaterThan(20);
      const bad = V.map((v, i) => [i, viewAgrees(v, u)] as const).filter(([, e]) => e !== null);
      expect(bad.slice(0, 3)).toEqual([]);
    });
    it(`${u}: null control (the first key changed)`, () => {
      const V = load(u);
      expect(V.filter(v => viewAgrees(v, u, { keyDelta: true }) !== null).length).toBeGreaterThan(V.length * 0.8);
    });
  }
  it('expmap: marked squares are drawn (tile blits beyond the blinking square)', () => {
    const V = load('expmap');
    expect(V.filter(v => v.calls.filter((c: [string]) => c[0] === 'blit').length > 20).length).toBeGreaterThan(5);
  });
});

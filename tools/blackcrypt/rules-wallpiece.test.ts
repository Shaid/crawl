/** Wall switches, fountains and special panels (game-rules 37) against the harness vectors; the positions come from the user's own S_1. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { extractWallPieceTables, switchDraw, panelDraw } from './rules-wallpiece';
import { CLICK_RECTS } from './remake/ui';

interface Sw { gfx: number; b4: number; bB: number; state: number; facing: number; depth: number; lat: number; ts: number; calls: number[][]; click: number[] }
interface Pn { w2: number; b7: number; wE: number; w10: number; depth: number; lat: number; obj: number; calls: number[][]; click: number[]; w1a1c: number }
const V = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, 'rules_oracle/vectors_wallpiece.json.gz'))).toString()) as { switch: Sw[]; panel: Pn[] };
const S1 = resolve(__dirname, '../../data/blackcrypt/extracted/bcdft_decompressed.bin'), T = existsSync(S1) ? extractWallPieceTables(new Uint8Array(readFileSync(S1))) : null;
const dirOf = (c: Sw) => (Math.log2(c.b4 >> 4) - c.facing) & 3;
const rect = (code: number) => { const r = CLICK_RECTS[code]; return [r.x, r.y, r.w, r.h, code]; };

describe('wall switches +0x2040E', () => {
  const port = (c: Sw, dir = dirOf(c), state = c.state, alt = c.ts !== 0) => ((c.bB >> 1) & 1 ? [] : switchDraw(T!, c.gfx, c.depth, c.lat, dir, state, alt).map(b => [b.desc, b.x, b.y]));
  it.skipIf(!T)('every blit equals the game\'s', () => { for (const c of V.switch) expect(port(c), JSON.stringify(c)).toEqual(c.calls); });
  it('the click region is written dead ahead on the party square, not for a hidden switch', () => {
    for (const c of V.switch) expect(c.click).toEqual(!((c.bB >> 1) & 1) && c.depth === 0 && c.lat === 0 && dirOf(c) === 0 ? rect(0x6d) : [0, 0, 0, 0, 0]);
  });
  it.skipIf(!T)('null controls: the wall to the left, the state turned over, one tileset for all', () => {
    const all = (f: (c: Sw) => number[][]) => V.switch.every(c => JSON.stringify(f(c)) === JSON.stringify(c.calls));
    expect(all(c => port(c))).toBe(true);
    expect(all(c => port(c, (dirOf(c) - 1) & 3))).toBe(false); expect(all(c => port(c, dirOf(c), 1 - c.state))).toBe(false); expect(all(c => port(c, dirOf(c), c.state, false))).toBe(false);
  });
});
describe('fountains and special panels +0x224C', () => {
  it('the pieces, the water, the click region and A4+0x1A1C equal the game\'s', () => {
    for (const c of V.panel) {
      const d = panelDraw(c, c.depth, c.lat);
      expect(d ? [[0x25340, d.panel ? 1 : 0], ...d.insets.map(k => [0x253a6, k]), ...(d.water ? [[0x2558c, d.water.effect, d.water.group, d.water.dx, 0]] : [])] : [], JSON.stringify(c)).toEqual(c.calls);
      expect(c.click).toEqual(d ? rect(0x6e) : [0, 0, 0, 0, 0]); expect(c.w1a1c).toBe(d?.water ? c.obj : 0);
    }
  });
});

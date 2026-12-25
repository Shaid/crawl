/**
 * A check sheet: the same squares of the Amiga maze with the Amiga walls (left) and the SNES walls (right), a row of poses per level (gitignored output).
 * Usage: npx tsx tools/wizardry6/snes/render-wall-sheet.ts <out.png> [poses per level] [seed] [first level] [last level]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writePNG } from '@seer-project/pipeline';
import { loadIndexedBank, loadSlots, renderThroughDungeon } from '../render-through-dungeon';
import { SCREEN_PALETTE } from '../screen';
import { parseLevels } from '../remake/engine';
import { snesWalls } from '../remake/node-art';

const [out = 'build/w6-snes/walls.png', per = '4', seed = '1', from = '0', to = '13'] = process.argv.slice(2), A = 'public/assets/wizardry6/amiga', j = (f: string) => JSON.parse(readFileSync(resolve(A, f), 'utf8'));
const slots = loadSlots(), bank = loadIndexedBank();
const levels = parseLevels(Array.from({ length: 14 }, (_, l) => j(`dungeon/level${String(l).padStart(2, '0')}.json`))), walls = snesWalls()!;
let r = Number(seed); const rnd = (n: number) => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return (r >>> 8) % n; };
const cells: Uint8Array[] = [];
for (let lv = Number(from); lv <= Number(to); lv++) {
  const L = levels[lv]!, q = { ...L.planes, level: lv }, spots: number[] = [];
  for (let c = 0; c < q.width * q.height; c++) if ((q.region?.[c] ?? -1) >= 0 && (q.wallA[c]! || q.wallB[c]! || q.feature?.[c])) spots.push(c);
  for (let n = 0, tries = 0; n < Number(per) && tries < 200; tries++) {
    const c = spots[rnd(spots.length)]!, x = c % q.width, y = Math.floor(c / q.width), facing = rnd(4);
    const px = walls.picture({ level: lv, x: x + L.origin.x, y: y + L.origin.y, facing, planes: q as never, origin: L.origin });
    if (!px) continue;
    const s = renderThroughDungeon(q as never, x, y, facing, slots, bank, L.origin), src = s.data, a = new Uint8Array(4 * 176 * 112), b = new Uint8Array(4 * 176 * 112);
    for (let v = 0; v < 112; v++) for (let u = 0; u < 176; u++) {
      const o = 4 * (v * 176 + u), e = SCREEN_PALETTE[src[(32 + v) * s.width + 72 + u]! & 15]!, p = px[v * 176 + u]!;
      a.set([e.r, e.g, e.b, 255], o); b.set([p & 255, (p >> 8) & 255, (p >> 16) & 255, 255], o);
    }
    cells.push(a, b); n++;
    console.log(`level ${lv} (${x}, ${y}) facing ${facing}`);
  }
}
const cols = 2 * Number(per), W = cols * 178, H = Math.ceil(cells.length / cols) * 114, rgba = new Uint8Array(4 * W * H).fill(255);
cells.forEach((c, n) => { for (let y = 0; y < 112; y++) rgba.set(c.subarray(704 * y, 704 * (y + 1)), 4 * ((Math.floor(n / cols) * 114 + y) * W + (n % cols) * 178)); });
writePNG(out, rgba, W, H);

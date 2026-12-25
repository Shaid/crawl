/**
 * Headless check frames of the Crystal Dragon view -> build/cache/crystaldragon/walker-frames/.
 *   npx tsx tools/crystaldragon/amiga/render-frames.ts [level area x y facing]...
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { renderScene, paletteRGB, VIEW_W, VIEW_H } from './scene.ts';
import { loadScene, readExe } from './load.ts';
import { readPalette, readNewGame } from './export-walker.ts';

function main() {
  const pal = paletteRGB(readPalette(readExe()));
  const out = resolve('build/cache/crystaldragon/walker-frames');
  mkdirSync(out, { recursive: true });
  const args = process.argv.slice(2).map(Number);
  const shots: number[][] = [];
  for (let i = 0; i + 5 <= args.length; i += 5) shots.push(args.slice(i, i + 5));
  if (!shots.length) { const n = readNewGame(); shots.push([n.level, n.area, n.x, n.y, n.facing]); }
  const S = 3;
  for (const [L, a, x, y, f] of shots) {
    const px = renderScene(loadScene(L!), a!, x!, y!, f!);
    const png = new PNG({ width: VIEW_W * S, height: VIEW_H * S });
    for (let yy = 0; yy < VIEW_H * S; yy++) for (let xx = 0; xx < VIEW_W * S; xx++) {
      const c = pal[px[Math.floor(yy / S) * VIEW_W + Math.floor(xx / S)]!]!;
      const o = (yy * VIEW_W * S + xx) * 4;
      png.data[o] = c[0]; png.data[o + 1] = c[1]; png.data[o + 2] = c[2]; png.data[o + 3] = 255;
    }
    const name = `L${L}_a${a}_${x}_${y}_f${f}.png`;
    writeFileSync(resolve(out, name), PNG.sync.write(png));
    console.log(resolve(out, name));
  }
}
if (import.meta.url === `file://${process.argv[1]}`) main();

/**
 * MM1 on the MM2 engine, run-time rule phase A1 (`rt-port-m1m2-art-cache`): extract the other platforms' art the art table picks, offline, from the user's ROMs.
 *
 *   npm run m1m2:art-extract                 # every reviewed row of tables/art.ts that picks NES, JP SNES or EUR SNES art
 *   npm run m1m2:art-extract -- --all        # every such candidate of every row (long: all view sets of all area rows)
 *   npm run m1m2:art-extract -- --out <dir>  # another output directory (default public/assets/mm1-on-mm2/art, gitignored)
 *
 * The npm script bundles this file with esbuild and runs it with node (tsx's name-keeping wrappers make the interpreters' per-step closures about 25 times
 * slower: a NES view 1 ms instead of ~28 ms, an EUR SNES view ~23 ms, a JP SNES view ~75 ms; every view set renders all 1,024 poses of each screen).
 * Reads data/mm1/nes/, data/mm2/snes/, data/mm2/snes-jp/ (the ROMs) and both titles' files (the built world's map, for the SNES views); writes PNGs and
 * index.json (art-assets.ts). Run it again after art-apply.ts changes the picks. User decision 2026-12-08: art from other platforms is extracted by tooling,
 * never at load or in play; the shell's view (view.ts) only reads these files and draws MM1 EGA for a pick whose file is missing.
 */
import { resolve } from 'node:path';
import { ART_ROWS } from './tables/art.ts';
import type { ArtRow } from './art.ts';
import { ART_ASSET_DIR } from './art-assets.ts';
import { nesRom, jpRom, eurRom } from './art-node.ts';
import { haveBoth, builtWorld } from './node-files.ts';
import { jobOf, extract } from './art-extract-lib.ts';

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const out = resolve(arg('--out') ?? resolve('public', ART_ASSET_DIR));
const job = jobOf(ART_ROWS as readonly ArtRow[], process.argv.includes('--all'));
console.log(`m1m2 art extract: ${job.pictures.length} monster pictures, ${job.views.length} view sets (${job.views.map(v => `${v.key}: ${v.screens.length} screens`).join(', ') || 'none'})`);
const needMap = job.views.some(v => v.key !== 'nes');
if (needMap && !haveBoth()) { console.log('the SNES views need both titles\' files (the built world\'s map); nothing written'); process.exit(1); }
const map = needMap ? builtWorld().map : new Uint8Array(0);
const roms = { nes: nesRom(), jp: jpRom(), eur: eurRom() };
const t0 = Date.now();
const index = extract(job, roms, map, out, s => console.log(s));
console.log(`wrote ${out}/index.json: ${Object.keys(index.pictures).length} pictures, ${Object.entries(index.views).map(([k, v]) => `${k} ${v.frames} frames in ${v.sheets.length} sheets`).join(', ') || 'no views'} (${Math.round((Date.now() - t0) / 1000)} s)`);

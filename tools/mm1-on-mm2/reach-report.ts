/**
 * MM1 on the MM2 engine: write the overland reachability report (docs/mm1-on-mm2/design.md 1.2) into the gitignored build/m1m2-reach/ (report.txt,
 * report.json). Integers and screen ids only. Needs both titles' files (data/mm1/dosega, data/mm2/amiga/data; MM1_DATA_DIR / MM2_DATA_DIR override).
 * usage: npx tsx tools/mm1-on-mm2/reach-report.ts [outdir]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtWorld, haveBoth } from './node-files';
import { reachReport, reportText } from './reach';

if (!haveBoth()) { console.error('mm1-on-mm2: both data/mm1/dosega and data/mm2/amiga/data are needed'); process.exit(1); }
const out = resolve(process.argv[2] ?? 'build/m1m2-reach');
const r = reachReport(builtWorld(), builtWorld({ gates: 'terrain' }));
mkdirSync(out, { recursive: true });
const text = reportText(r);
writeFileSync(resolve(out, 'report.txt'), text + '\n');
writeFileSync(resolve(out, 'report.json'), JSON.stringify(r, null, 1) + '\n');
console.log(text);
console.log(`\nwritten to ${out}`);

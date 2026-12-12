/**
 * MM1 on the MM2 engine, round R6: apply the user's review picks to tables/art.ts (docs/mm1-on-mm2/design.md 6).
 *
 *   npx tsx tools/mm1-on-mm2/art-apply.ts build/m1m2-art/picks.txt
 *
 * The picks file is what the review sheet (build/m1m2-art/index.html) downloads: lines `m<picture>=<choice>` / `a<area row>=<choice>`, choice = an MM2
 * candidate, `ega`, or (R6b) `nes<id>` / `nes` for a NES picture / the NES view. Each listed row becomes reviewed with that choice; other rows are unchanged. Needs no game files (the table holds the candidates).
 * A1 (2026-12-13): NES / JP / EUR picks draw only after `npm run m1m2:art-extract` has written their files (public/assets/mm1-on-mm2/art/); run it after this.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyPicks, formatArtTable, reviewedCount, type ArtRow } from './art.ts';
import { ART_ROWS, ART_FINGERPRINT } from './tables/art.ts';

const file = process.argv[2];
if (!file) { console.log('usage: npx tsx tools/mm1-on-mm2/art-apply.ts <picks.txt>'); process.exit(1); }
const { rows, applied, errors } = applyPicks(ART_ROWS as readonly ArtRow[], readFileSync(resolve(file), 'utf8'));
for (const e of errors) console.log(`skipped ${e}`);
const table = resolve('tools/mm1-on-mm2/tables/art.ts');
writeFileSync(table, formatArtTable(rows, ART_FINGERPRINT));
const c = reviewedCount(rows);
console.log(`applied ${applied} picks; ${c.reviewed} of ${c.total} rows reviewed, ${c.mm2} draw MM2 art, ${c.nes} NES art; wrote ${table}`);
if (c.nes + c.jp + c.snes) console.log(`${c.nes + c.jp + c.snes} rows pick NES / SNES art: run npm run m1m2:art-extract to write their files (the game draws MM1 EGA until then)`);

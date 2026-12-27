/**
 * The second half of `npm run mm3:extract:vga`: for every picture file both asset sets hold, which DOS frame stands for
 * each Amiga frame -> public/assets/mm3/dosvga/engine/map.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { matchFile, type FrameMap } from './match.ts';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
const amiga = json('public/assets/mm3/amiga/engine/sheets.json') as { palette: number[][]; tables: string; files: Record<string, string> };
const film = json('public/assets/mm3/amiga/engine/film.json') as { files: Record<string, string> };
const dos = json('public/assets/mm3/dosvga/engine/sheets.json') as { palette: number[][]; patterns: number[]; files: Record<string, string> };

const map: FrameMap = {};
const tables = bytes(amiga.tables), palettes = { amiga: amiga.palette, dos: dos.palette };
let frames = 0, renumbered = 0;
const kept: string[] = [];
for (const [name, data] of Object.entries({ ...film.files, ...amiga.files })) {
  // scroll.dat and the .raw screens have no frames
  if (!dos.files[name] || !/\.(vga|mon|fac|icn|pic|out|til|brd|sky)$/.test(name)) continue;
  const parts = [bytes(dos.files[name]!)];
  while (dos.files[`${name}#${parts.length}`]) parts.push(bytes(dos.files[`${name}#${parts.length}`]!));
  const found = matchFile(name, bytes(data), parts, tables, dos.patterns, palettes);
  map[name] = found;
  if (!found) { kept.push(name); continue; }
  frames += found.length;
  renumbered += found.filter((s, i) => s.f !== i || s.m || s.s || s.half || s.p).length;
}
writeFileSync('public/assets/mm3/dosvga/engine/map.json', JSON.stringify(map));
console.log(`mm3 vga frame map: ${Object.keys(map).length} files, ${frames} frames, ${renumbered} under another number or form`);
console.log(`  nothing in common (the Amiga picture stays): ${kept.join(' ') || 'none'}`);

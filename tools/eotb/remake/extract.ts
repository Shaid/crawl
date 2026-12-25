/**
 * Offline extractor for the EOB1 (DOS) remake: unpacks the user's PAK files into gitignored
 * `public/assets/eotb/dosvga/engine/` (levels.json: level scripts and mazes, decompressed) and `.../engine/wallsets/`
 * (tiles, view map, palette in the walker renderer's format). The play path only loads these.
 *   npx tsx tools/eotb/remake/extract.ts [dataDir] [outDir]
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePak } from './pak.ts';
import { decompressLCW } from '../lcw.ts';
import { parseInfLevelData } from '../decode-inf.ts';
import { monsterPages } from './play.ts';
import { readCampButtons, readCreateTables, readDataSegment } from './exe.ts';
import type { GameText } from './levels.ts';

/** the common Kyra bitmap header: u16 size, u16 type (0 raw, 3 runs, 4 LCW), u32 unpacked size, u16 palette size */
export function unpack(data: Uint8Array): Uint8Array {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const type = v.getUint16(2, true), size = v.getUint32(4, true), body = data.subarray(10 + v.getUint16(8, true));
  if (type === 0) return body.slice(0, size);
  if (type === 3) return runs(body, size);
  if (type !== 4) throw new Error(`unknown compression type ${type}`);
  return decompressLCW(body, size);
}

/** type 3, as EOB2's `START.EXE` unpacks it (0x33FC4): a control byte 1..127 copies, 128..255 repeats one byte
 * 256 - n times, 0 is followed by a big-endian count and the byte */
function runs(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0, at = 0; at < size && i < src.length;) {
    const c = src[i++]!;
    if (c && c < 128) { out.set(src.subarray(i, i + Math.min(c, size - at)), at); i += c; at += c; continue; }
    let n = 256 - c;
    if (!c) { n = (src[i]! << 8) | src[i + 1]!; i += 2; }
    out.fill(src[i++]!, at, Math.min(size, at + n));
    at += n;
  }
  return out;
}

const vga = (v: number) => ((v & 0x3f) << 2) | (v & 3);

export function wallSet(vcnFile: Uint8Array, vmpFile: Uint8Array, pal: Uint8Array) {
  const vcn = unpack(vcnFile);
  const numTiles = vcn[0]! | (vcn[1]! << 8);
  // two colour tables: the first for the backdrop, the second for the walls
  const coloured = (at: number) => Array.from({ length: numTiles }, (_, t) => Array.from({ length: 64 }, (_, i) => { const b = vcn[34 + t * 32 + (i >> 1)]!; return vcn[at + (i & 1 ? b & 15 : b >> 4)]!; }));
  const tiles = coloured(2), wallColours = coloured(18);
  const u16 = (o: number) => vmpFile[o]! | (vmpFile[o + 1]! << 8);
  const entries = Array.from({ length: u16(0) }, (_, i) => u16(2 + 2 * i));
  const ref = (e: number): [number, boolean, boolean] => [e & 0x3fff, (e & 0x4000) !== 0, (e & 0x8000) !== 0];
  // layout: 15 rows of 22 backdrop entries, then 431 per wall type (the shape tools/eotb/renderer.ts takes)
  const backdrop = Array.from({ length: 22 }, (_, x) => Array.from({ length: 15 }, (_, y) => ref(entries[y * 22 + x]!)));
  const wallTiles = Array.from({ length: 6 }, (_, w) => entries.slice(330 + 431 * w, 330 + 431 * (w + 1)).map(ref));
  const palette = Array.from({ length: 256 }, (_, i): [number, number, number] => (i * 3 + 2 < pal.length ? [vga(pal[i * 3]!), vga(pal[i * 3 + 1]!), vga(pal[i * 3 + 2]!)] : [0, 0, 0]));
  return { numTiles, palette, tiles, wallTiles: wallColours, vmp: { header: entries.length, backdrop, wallTiles } };
}

export const LEVELS = 12;

/** every entry of the EOBDATAn.PAK files of a data directory */
export function readPaks(dataDir: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const f of readdirSync(dataDir).sort()) {
    if (!/^EOBDATA\d\.PAK$/i.test(f)) continue;
    for (const [n, b] of parsePak(readFileSync(join(dataDir, f)))) files.set(n, b);
  }
  return files;
}

const need = (files: Map<string, Uint8Array>, n: string) => { const b = files.get(n); if (!b) throw new Error(`${n} is not in the PAK files`); return b; };

/** the level scripts and mazes, decompressed */
export function levelFiles(files: Map<string, Uint8Array>): { inf: Uint8Array; maze: Uint8Array }[] {
  return Array.from({ length: LEVELS }, (_, i) => {
    const maze = need(files, `LEVEL${i + 1}.MAZ`);
    return { inf: unpack(need(files, `LEVEL${i + 1}.INF`)), maze: maze.length === 4102 ? maze : unpack(maze) };
  });
}

export function extract(dataDir: string, outDir: string): number {
  const files = readPaks(dataDir);
  mkdirSync(join(outDir, 'wallsets'), { recursive: true });
  const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');
  writeFileSync(join(outDir, 'levels.json'), JSON.stringify({ levels: levelFiles(files).map(l => ({ inf: b64(l.inf), maz: b64(l.maze) })) }));
  for (const s of ['BRICK', 'BLUE', 'DROW', 'GREEN', 'XANATHA']) {
    writeFileSync(join(outDir, 'wallsets', `${s.toLowerCase()}.json`), JSON.stringify(wallSet(need(files, `${s}.VCN`), need(files, `${s}.VMP`), need(files, `${s}.PAL`))));
  }
  const exe = readFileSync(join(dataDir, 'EOB.EXE'));
  writeFileSync(join(outDir, 'gfx.json'), JSON.stringify({ ...graphics(files), text: gameText(exe), meetings: meetingData(files, exe),
    font: b64(readFileSync(join(dataDir, 'FONT6.FNT'))), font8: b64(readFileSync(join(dataDir, 'FONT8.FNT'))), create: readCreateTables(exe), camp: readCampButtons(exe) }));
  return LEVELS;
}

/** the story texts of `TEXT.DAT` (a table of word offsets, then the strings) and the cells of the meetings' picture page */
export function meetingData(files: Map<string, Uint8Array>, exe: Uint8Array) {
  const t = need(files, 'TEXT.DAT'), u16 = (at: number) => t[at]! | (t[at + 1]! << 8);
  const story = Array.from({ length: u16(0) >> 1 }, (_, i) => { let s = ''; for (let k = u16(2 * i); k < t.length && t[k]; k++) s += String.fromCharCode(t[k]!); return s; });
  return { story, cells: Array.from(readDataSegment(exe).slice(0x7b2b, 0x7b77)) };
}

/** where the camp's messages stand in the loaded program (segment 2003 above the load address), and in the data segment */
const MESSAGES = { at: 0x20030, count: 60 } as const;
export function gameText(exe: Uint8Array): GameText {
  const ds = readDataSegment(exe), header = (exe[8]! | (exe[9]! << 8)) * 16;
  const str = (b: Uint8Array, at: number) => { let t = ''; for (let i = at; b[i]; i++) t += String.fromCharCode(b[i]!); return t; };
  let p = header + MESSAGES.at;
  const messages = Array.from({ length: MESSAGES.count }, () => { const t = str(exe, p); p += t.length + 1; return t; });
  return { messages, prayed: str(ds, 0x7f46), memorised: str(ds, 0x7f55), healed: str(ds, 0x7f67), camped: str(ds, 0x7f93) };
}

/** the 320 x 200 pages the view and the play screen cut pictures from, the decoration tables and the item files */
export function graphics(files: Map<string, Uint8Array>) {
  const b64 = (a: Uint8Array) => Buffer.from(a).toString('base64');
  const pages = new Set(['DOOR', 'ITEML1', 'ITEMS1', 'THROWN', 'ITEMICN', 'PLAYFLD', 'INVENT', 'CHARGENA', 'CHARGEN', 'CHARGENB', 'DECORATE', 'OUTTAKE']), dats = new Set<string>();
  for (const l of levelFiles(files)) {
    for (const m of monsterPages(l.inf)) pages.add(m.page);
    for (const r of parseInfLevelData(l.inf).decorationLoads) {
      pages.add(r.cpsFile.toUpperCase().replace(/\..*$/, ''));
      dats.add(r.decFile.toUpperCase());
    }
  }
  return {
    pages: Object.fromEntries([...pages].map(n => [n, b64(unpack(need(files, `${n}.CPS`)))])),
    dats: Object.fromEntries([...dats].map(n => [n, b64(need(files, n))])),
    items: b64(need(files, 'ITEM.DAT')), itemTypes: b64(need(files, 'ITEMTYPE.DAT')),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'extract.ts')) {
  const root = resolve(import.meta.dirname, '../../..');
  const data = process.argv[2] ?? join(root, 'data/eotb/dosvga');
  const out = process.argv[3] ?? join(root, 'public/assets/eotb/dosvga/engine');
  console.log(`eotb/dosvga: ${extract(data, out)} levels and 5 wall sets -> ${out}`);
}

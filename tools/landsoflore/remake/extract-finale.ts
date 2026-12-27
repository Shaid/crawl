/**
 * The closing program's files for the shell: its names and tables out of the user's `FINALE.EXE`, the files of its
 * three archives, its blend tables and the text font, all as they are, into the gitignored engine assets. Run by
 * `npm run lol:extract`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureExtracted } from '../export-dungeon.ts';
import { readPak } from '../pak.ts';
import { readFinaleData } from '../finale-data.ts';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const DIR = 'DATA/ENG';
const ARCHIVES = ['FINALE.PAK', 'FINALE1.PAK', 'FINALE2.PAK'];

export function exportFinale(iso: string, cache: string, out: string): void {
  ensureExtracted(iso, cache, ['FINALE.EXE', 'NEW6P.FNT', ...ARCHIVES].map(n => `${DIR}/${n}`));
  const read = (n: string) => readFileSync(join(cache, DIR, n));
  const exe = read('FINALE.EXE'), data = readFinaleData(exe);
  const files: Record<string, string> = {};
  for (const a of ARCHIVES) for (const [name, bytes] of readPak(read(a))) files[name] = b64(bytes);
  // the program's window table (DS:468, 16 bytes a window: x in bytes, y, width in bytes, height) and the two sets of
  // 16 colours its text is printed with (DS:94, e5e)
  const head = exe.readUInt16LE(8) * 16, base = head + exe.readUInt16LE(head + 1) * 16;
  // the cross fade's tables are loose files beside the program (its timed script names them)
  ensureExtracted(iso, cache, [`${DIR}/*.TAB`]);
  for (const name of readdirSync(join(cache, DIR))) if (name.toUpperCase().endsWith('.TAB')) files[name.toUpperCase()] = b64(read(name));
  const windows = Array.from({ length: 10 }, (_, n) => [0, 1, 2, 3].map(i => exe.readUInt16LE(base + 0x468 + 16 * n + 2 * i)));
  const colours = { intro: [...exe.subarray(base + 0x94, base + 0xa4)], credits: [...exe.subarray(base + 0xe5e, base + 0xe6a)] };
  writeFileSync(join(out, 'finale.json'), JSON.stringify({ data, windows, colours, files, font: b64(read('NEW6P.FNT')) }));
}

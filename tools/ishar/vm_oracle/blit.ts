/**
 * Every bitmap of every Ishar script, drawn by the original routines and by our renderer: plain, mirrored, clipped
 * at the top left, clipped at the bottom right, at an odd column. Needs the user's files and the Unicorn environment.
 *
 *   npx tsx tools/ishar/vm_oracle/blit.ts [--scripts A,B] [--part K/N] [--null]
 *
 * --null moves our picture one column: (nearly) every case must then differ.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { findIsharDirectory, resolveIsharSlot } from '../../shared/ishar-sprites.ts';
import { Mem, Ram } from '../vm/index.ts';
import { Screen } from '../remake/screen.ts';
import { DATA, nodeInstall } from '../remake/node-install.ts';

const value = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const nullControl = process.argv.includes('--null');
const only = value('--scripts')?.split(',');
const [part, parts] = (value('--part') ?? '1/1').split('/').map(Number) as [number, number];
const BITMAPS = new Set([0x00, 0x02, 0x10, 0x12, 0x14, 0x16]);
const BACKGROUND = 0xa5;
const SCRIPT = 0x100000, ELEMENT = 0x1f0000;

const dir = mkdtempSync(join(tmpdir(), 'ishar-blit-'));
const scripts = Object.entries(nodeInstall().scripts).sort().filter(([n], i) => (only ? only.includes(n) : i % parts === part - 1));

type Case = [slot: number, x: number, y: number, mirrored: number];
const jobs: { name: string; data: string; bytes: Uint8Array; cases: Case[]; types: number[] }[] = [];
for (const [name, s] of scripts) {
  const bytes = new Uint8Array(Buffer.from(s.data, 'base64'));
  const directory = findIsharDirectory(bytes);
  if (!directory) continue;
  const cases: Case[] = [], types: number[] = [];
  for (let i = 0; i < directory.length; i++) {
    const slot = directory.dirOff + directory.baseDelta + i * 4;
    const header = resolveIsharSlot(bytes, directory, i);
    if (header < 0 || !BITMAPS.has(bytes[header]!)) continue;
    const w = ((bytes[header + 2]! << 8) | bytes[header + 3]!) + 1, h = ((bytes[header + 4]! << 8) | bytes[header + 5]!) + 1;
    if (w < 1 || h < 1 || w > 320 || h > 200) continue;
    for (const c of [[slot, 16, 8, 0], [slot, 16, 8, 1], [slot, -7, -3, 0], [slot, 320 - (w >> 1), 200 - (h >> 1), 0],
      [slot, 13, 5, 0]] as Case[]) { cases.push(c); types.push(bytes[header]!); }
  }
  if (!cases.length) continue;
  const data = join(dir, name);
  writeFileSync(data, bytes);
  jobs.push({ name, data, bytes, cases, types });
}

const memory = new Uint8Array(0x200000);
const ram = new Ram(new Mem(memory));
ram.w16(0xb588, 0);
ram.w16(0xb58a, 0);
ram.w16(0xb58c, 319);
ram.w16(0xb58e, 199);
function ours(bytes: Uint8Array, [slot, x, y, mirrored]: Case): Uint8Array {
  memory.set(bytes, SCRIPT);
  ram.w32(ELEMENT + 8, (mirrored << 24) | (SCRIPT + slot));
  ram.w16(ELEMENT + 0x0c, x + (nullControl ? 1 : 0));
  ram.w16(ELEMENT + 0x0e, y);
  const screen = new Screen(new Uint8Array(320 * 200).fill(BACKGROUND));
  screen.blit(ram, ELEMENT);
  return screen.pixels;
}

const python = resolve('tools/mm2/rules_oracle/.venv/bin/python');
let cases = 0, equal = 0, errors = 0;
const bad = new Map<string, number>(), examples: string[] = [];
try {
  // --show N: keep case N of the first script and print how the two pictures differ
  const show = value('--show') === undefined ? null : Number(value('--show'));
  const kept = join(dir, 'kept');
  const theirs = JSON.parse(execFileSync(python, [resolve('tools/ishar/vm_oracle/blit.py'), join(DATA, 'T.X')],
    { input: JSON.stringify(jobs.map((j, k) => ({ data: j.data, cases: j.cases, ...(k === 0 && show !== null ? { dump: show, out: kept } : {}) }))), maxBuffer: 1 << 26, stdio: ['pipe', 'pipe', 'inherit'] }).toString()) as string[][];
  if (show !== null) {
    const a = new Uint8Array(readFileSync(kept)), b = ours(jobs[0]!.bytes, jobs[0]!.cases[show]!);
    const diff = [...a.keys()].filter(i => a[i] !== b[i]);
    const c = jobs[0]!.cases[show]!;
    // greyscale: the original left, ours right
    const png = new PNG({ width: 640, height: 200 });
    for (let y = 0; y < 200; y++) for (let x = 0; x < 640; x++) {
      const v = (x < 320 ? a : b)[y * 320 + (x % 320)]!;
      png.data.set([(v * 37) & 255, (v * 91) & 255, (v * 53) & 255, 255], (y * 640 + x) * 4);
    }
    writeFileSync(resolve('build/cache/ishar-vm/blit.png'), PNG.sync.write(png));
    const at = c[0] + new DataView(jobs[0]!.bytes.buffer).getInt32(c[0]);
    console.log('case', c, 'header', [...jobs[0]!.bytes.subarray(at, at + 8)].join(' '), 'differ', diff.length);
    console.log(diff.slice(0, 24).map(i => `${i % 320},${(i / 320) | 0}:${a[i]!.toString(16)}/${b[i]!.toString(16)}`).join(' '));
  }
  jobs.forEach((job, k) => job.cases.forEach((c, i) => {
    const want = theirs[k]![i]!;
    cases++;
    if (want.startsWith('error')) { errors++; if (examples.length < 6) examples.push(`${job.name} type ${job.types[i]!.toString(16)}: ${want}`); return; }
    if (createHash('sha1').update(ours(job.bytes, c)).digest('hex') === want) { equal++; return; }
    const what = `type ${job.types[i]!.toString(16)} ${['plain', 'mirrored', 'top-left', 'bottom-right', 'odd column'][i % 5]}`;
    bad.set(what, (bad.get(what) ?? 0) + 1);
    if (examples.length < 6) examples.push(`${job.name} case ${i}: ${what}`);
  }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`scripts ${jobs.length}, cases ${cases}, equal ${equal}, original failed ${errors}, differing ${cases - equal - errors}`);
if (bad.size) console.log([...bad].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join('; '));
for (const e of examples) console.log(e);

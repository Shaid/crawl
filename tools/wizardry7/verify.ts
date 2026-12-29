#!/usr/bin/env npx tsx
/**
 * Compare view.ts and maze.ts with the game's own routines.
 *
 *   npx tsx tools/wizardry7/export-data.ts
 *   <venv>/bin/python tools/wizardry7/capture_views.py
 *   <venv>/bin/python tools/wizardry7/oracle/oracle.py build/wizardry7/oracle.json
 *   npx tsx tools/wizardry7/verify.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseMazeSet, parsePic } from './pictures.ts';
import { drawView, type DrawOp, type ViewAssets } from './view.ts';
import { edge, parseLevel, sectionTable, type Dir } from './maze.ts';

const assets = resolve('public/assets/wizardry7/pc');
const data = resolve('data/wizardry7/gold');
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(p));
const oracle = JSON.parse(readFileSync(resolve(process.argv[2] ?? 'build/wizardry7/oracle.json'), 'utf8')) as {
  views: Array<[number, number, number, number, string]>;
  viewsFailed: number;
  walls: Record<string, { type: number; values: string }>;
};

interface LevelViews {
  sets: Record<string, string>;
  pics: Record<string, number>;
  poses: Record<string, number[]>;
  lists: DrawOp[][];
}

const cache = new Map<number, { views: LevelViews; art: ViewAssets }>();
function level(id: number): { views: LevelViews; art: ViewAssets } {
  let entry = cache.get(id);
  if (!entry) {
    const views = JSON.parse(readFileSync(resolve(assets, `views/level${String(id).padStart(2, '0')}.json`), 'utf8')) as LevelViews;
    const art: ViewAssets = { sets: [], pics: [], shadeLimit: read(resolve(assets, 'shade-limit.bin')) };
    for (const [slot, name] of Object.entries(views.sets)) art.sets[Number(slot)] = parseMazeSet(read(resolve(data, name)));
    for (const [slot, n] of Object.entries(views.pics)) {
      art.pics[Number(slot)] = parsePic(read(resolve(data, `MON${String(n).padStart(2, '0')}.PIC`))) ?? undefined;
    }
    cache.set(id, (entry = { views, art }));
  }
  return entry;
}

const sha = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');
let same = 0, turned = 0, unmirrored = 0, mirrorViews = 0;
const bad: string[] = [];
for (const [id, x, y, facing, hash] of oracle.views) {
  const { views, art } = level(id);
  const ops = (f: number): DrawOp[] => views.lists[views.poses[`${x},${y}`]![f]!] ?? [];
  if (sha(drawView(ops(facing), art)) === hash) same++;
  else bad.push(`${id}:${x},${y},${facing}`);
  // null controls: another facing, and mirrored pieces drawn unmirrored
  if (sha(drawView(ops((facing + 1) % 4), art)) === hash) turned++;
  if (ops(facing).some((o) => o[0] === 1 && o[4] !== -1)) {
    mirrorViews++;
    const flat = ops(facing).map((o): DrawOp => (o[0] === 1 && o[4] !== -1 ? [1, o[1], o[4], o[3], -1] : o));
    if (sha(drawView(flat, art)) === hash) unmirrored++;
  }
}
console.log(`views: ${same} of ${oracle.views.length} equal (${oracle.viewsFailed} without verdict)`);
console.log(`  controls: next facing equal ${turned}; mirroring removed equal ${unmirrored} of ${mirrorViews}`);
if (bad.length) console.log(`  different: ${bad.slice(0, 10).join(' ')}`);

const sections = sectionTable(read(resolve(data, 'MASTER.HDR')));
const scenario = read(resolve(data, 'SCENARIO.GLD'));
const maze = sections[2]!;
let edges = 0, equal = 0, swapped = 0;
for (const [id, w] of Object.entries(oracle.walls)) {
  const at = maze.offset + Number(id) * maze.size;
  const lv = parseLevel(scenario.subarray(at, at + maze.size));
  for (let cell = 0; cell < 1024; cell++) {
    for (let d = 0; d < 4; d++) {
      const want = parseInt(w.values[cell * 4 + d]!, 16);
      edges++;
      if (edge(lv, cell, d as Dir, w.type) === want) equal++;
      if (edge(lv, cell, ((d + 1) % 4) as Dir, w.type) === want) swapped++;
    }
  }
}
console.log(`edges: ${equal} of ${edges} equal (control, direction off by one: ${swapped})`);
process.exit(same === oracle.views.length && equal === edges ? 0 : 1);

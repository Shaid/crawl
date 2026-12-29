#!/usr/bin/env npx tsx
/**
 * Compare walk.ts, view.ts and maze.ts with the game's own routines.
 *
 *   <venv>/bin/python tools/wizardry7/oracle/walk_oracle.py build/wizardry7/walk.json
 *   <venv>/bin/python tools/wizardry7/oracle/oracle.py build/wizardry7/oracle.json
 *   <venv>/bin/python tools/wizardry7/oracle/msg_oracle.py build/wizardry7/msg.json
 *   npx tsx tools/wizardry7/verify.ts            (writes the pieces the views use)
 *   <venv>/bin/python tools/wizardry7/oracle/bitmap_oracle.py build/wizardry7/bitmaps.json
 *   npx tsx tools/wizardry7/verify.ts
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseMazeSet, parsePic } from './pictures.ts';
import { bitmapKind, parseBitmap, type Bitmap } from './bitmaps.ts';
import { drawView, viewLimits, type DrawOp, type ViewAssets } from './view.ts';
import { edge, parseLevel, sectionTable, type Dir } from './maze.ts';
import { walkView, type WalkInput } from './walk.ts';
import { findRun, parseMessageIndex, readMessage } from './messages.ts';
import { exeReader, levelType, readProgram, SHADE_LIMIT_VA } from './program.ts';
import { slotAnchors, walkTables } from './setup.ts';

const data = resolve('data/wizardry7/gold');
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(p));
const file = (name: string): Uint8Array => read(resolve(data, name));
const sha = (b: Uint8Array | string): string => createHash('sha1').update(b).digest('hex');

const sections = sectionTable(file('MASTER.HDR'));
const scenario = file('SCENARIO.GLD');
const record = (section: number, i: number): Uint8Array => {
  const s = sections[section]!;
  return scenario.subarray(s.offset + i * s.size, s.offset + (i + 1) * s.size);
};
const pictureRecords = scenario.subarray(sections[8]!.offset, sections[8]!.offset + sections[8]!.size * sections[8]!.count);
const exe = exeReader(file('WIZARD.EXE'));
const tables = walkTables(exe);
const program = readProgram(exe);

interface Setup { input: Omit<WalkInput, 'block' | 'col' | 'row' | 'gx' | 'gy' | 'facing' | 'time'>; art: ViewAssets }
const cache = new Map<number, Setup>();
function setup(level: number): Setup {
  let entry = cache.get(level);
  if (!entry) {
    const kind = levelType(exe, level);
    const { sets, pics } = program.loads[kind.type]!;
    const art: ViewAssets = { sets: [], pics: [], shadeLimit: exe(SHADE_LIMIT_VA, 256), limits: viewLimits(program) };
    for (const [slot, name] of Object.entries(sets)) art.sets[Number(slot)] = parseMazeSet(file(`${name}.VGA`));
    for (const [slot, n] of Object.entries(pics)) {
      art.pics[Number(slot)] = parsePic(file(`MON${String(n).padStart(2, '0')}.PIC`)) ?? undefined;
    }
    cache.set(level, (entry = { input: { level, ...kind, maze: record(2, level), tables, program, anchors: slotAnchors(pictureRecords, pics) }, art }));
  }
  return entry;
}

function pose(level: number, x: number, y: number, facing: number, more: Partial<WalkInput>): WalkInput {
  const maze = record(2, level);
  for (let block = 0; block < 16; block++) {
    const col = x - maze[0x490 + block]!;
    const row = y - maze[0x4a0 + block]!;
    if (col >= 0 && col < 8 && row >= 0 && row < 8) {
      return { ...setup(level).input, block, col, row, gx: x, gy: y, facing, time: 0, ...more };
    }
  }
  throw new Error(`no square ${x},${y} in level ${level}`);
}

let failures = 0;
const walkFile = resolve(process.argv[2] ?? 'build/wizardry7/walk.json');
if (existsSync(walkFile)) {
  const oracle = JSON.parse(readFileSync(walkFile, 'utf8')) as Array<{
    level: number; type: number; sets: Record<string, string>; pics: Record<string, number>;
    failed: number; poses: Array<[number, number, number, number, number, number, string]>;
  }>;
  let total = 0, same = 0, failed = 0, setups = 0;
  const controls = { facing: 0, anchors: 0, parity: 0, time: 0 };
  // every wall piece the views ask for, for bitmap_oracle.py
  const used = new Set<string>();
  const bad: string[] = [];
  for (const lv of oracle) {
    const { sets, pics } = program.loads[levelType(exe, lv.level).type]!;
    const norm = (o: Record<string, unknown>): string => JSON.stringify(Object.entries(o).map(([k, v]) => [k, String(v).replace('.VGA', '')]).sort());
    if (levelType(exe, lv.level).type === lv.type && norm(sets) === norm(lv.sets) && norm(pics) === norm(lv.pics)) setups++;
    failed += lv.failed;
    for (const [x, y, facing, time, phase, rand, hash] of lv.poses) {
      const input = pose(lv.level, x, y, facing, { time, phase, random: () => rand });
      const run = (i: WalkInput): boolean => sha(JSON.stringify(walkView(i))).slice(0, 20) === hash;
      total++;
      for (const o of walkView(input)) if (o[0] === 1) used.add(JSON.stringify([lv.level, ...o.slice(1)]).replace(/^\[\d+/, `["${sets[o[1]]}"`));
      if (run(input)) same++;
      else if (bad.length < 40) bad.push(`${lv.level},${x},${y},${facing}`);
      if (total % 16 === 0) {
        // null controls: each must stop matching
        if (run({ ...input, facing: (facing + 1) % 4 })) controls.facing++;
        if (run({ ...input, anchors: new Uint8Array(input.anchors.length) })) controls.anchors++;
        if (run({ ...input, level: lv.level, gx: input.gx + 1 })) controls.parity++;
        if (run({ ...input, time: time + 360 })) controls.time++;
      }
    }
  }
  writeFileSync(resolve('build/wizardry7/used-pieces.json'), `[${[...used].join(',')}]`);
  console.log(`level set-ups: ${setups} of ${oracle.length} equal`);
  console.log(`draw lists: ${same} of ${total} equal (${failed} without verdict)`);
  console.log(`  controls on ${Math.floor(total / 16)}: next facing equal ${controls.facing}; picture places zeroed ${controls.anchors}; wrong parity ${controls.parity}; six hours later ${controls.time}`);
  if (bad.length) console.log(`  different: ${bad.join(' ')}`);
  failures += total - same + oracle.length - setups;
}

const doorFile = resolve('build/wizardry7/doors.json');
if (existsSync(doorFile)) {
  const oracle = JSON.parse(readFileSync(doorFile, 'utf8')) as Array<{
    level: number; failed: number; poses: Array<[number, number, number, number, number, number, number, string]>;
  }>;
  let total = 0, same = 0, failed = 0, without = 0;
  for (const lv of oracle) {
    failed += lv.failed;
    for (const [x, y, facing, time, phase, rand, door, hash] of lv.poses) {
      const input = pose(lv.level, x, y, facing, { time, phase, random: () => rand });
      const run = (i: WalkInput): boolean => sha(JSON.stringify(walkView(i))).slice(0, 20) === hash;
      total++;
      if (run({ ...input, door })) same++;
      if (run(input)) without++; // control: the same pose with the door shut
    }
  }
  console.log(`door frames: ${same} of ${total} draw lists equal (${failed} without verdict; control, door shut: ${without})`);
  failures += total - same;
}

const pixelFile = resolve(process.argv[3] ?? 'build/wizardry7/oracle.json');
const oracle = JSON.parse(readFileSync(pixelFile, 'utf8')) as {
  views: Array<[number, number, number, number, number, number, number, string]>;
  viewsFailed: number;
  walls: Record<string, { type: number; values: string }>;
};
let same = 0, turned = 0, unmirrored = 0, mirrorViews = 0, unplaced = 0;
const bad: string[] = [];
for (const [id, x, y, facing, time, phase, rand, hash] of oracle.views) {
  const { art } = setup(id);
  const input = pose(id, x, y, facing, { time, phase, random: () => rand });
  const ops = walkView(input);
  if (sha(drawView(ops, art)) === hash) same++;
  else bad.push(`${id}:${x},${y},${facing}`);
  if (sha(drawView(walkView({ ...input, facing: (facing + 1) % 4 }), art)) === hash) turned++;
  if (sha(drawView(walkView({ ...input, anchors: new Uint8Array(input.anchors.length) }), art)) === hash) unplaced++;
  if (ops.some((o) => o[0] === 1 && o[4] !== -1)) {
    mirrorViews++;
    const flat = ops.map((o): DrawOp => (o[0] === 1 && o[4] !== -1 ? [1, o[1], o[4], o[3], -1] : o));
    if (sha(drawView(flat, art)) === hash) unmirrored++;
  }
}
console.log(`pixels: ${same} of ${oracle.views.length} views equal (${oracle.viewsFailed} without verdict)`);
console.log(`  controls: next facing equal ${turned}; picture places zeroed ${unplaced}; mirroring removed ${unmirrored} of ${mirrorViews}`);
if (bad.length) console.log(`  different: ${bad.slice(0, 10).join(' ')}`);
failures += oracle.views.length - same;

let edges = 0, equal = 0, swapped = 0;
for (const [id, w] of Object.entries(oracle.walls)) {
  const lv = parseLevel(record(2, Number(id)));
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
const messageFile = resolve('build/wizardry7/msg.json');
if (existsSync(messageFile)) {
  const want = JSON.parse(readFileSync(messageFile, 'utf8')) as { found: Array<[number, string]>; missing: number[] };
  const runs = parseMessageIndex(file('MSG.HDR'));
  const text = file('MSG.GLD');
  const buffer = (b: Uint8Array): string => {
    const out = new Uint8Array(600).fill(0xaa);
    out.set(b);
    out[b.length] = 0;
    return sha(out).slice(0, 20);
  };
  let same = 0, next = 0, longest = 0, crossing = 0;
  for (const [n, hash] of want.found) {
    const got = readMessage(runs, text, n);
    if (!got) continue;
    if (buffer(got) === hash) same++;
    longest = Math.max(longest, got.length);
    const other = readMessage(runs, text, n + 1);
    if (other && buffer(other) === hash) next++;
  }
  for (const run of runs) {
    let at = run.block * 1024 + run.offset;
    for (let k = 0; k <= run.extra; k++) {
      if ((at % 1024) + text[at]! + 1 > 1024) crossing++;
      at += text[at]! + 1;
    }
  }
  const absent = want.missing.filter((n) => !findRun(runs, n)).length;
  console.log(`messages: ${same} of ${want.found.length} equal (longest ${longest} bytes, ${crossing} run into the next block); ${absent} of ${want.missing.length} missing numbers missing here too`);
  console.log(`  control: the next number's message equal ${next}`);
  failures += want.found.length - same + want.missing.length - absent;
}

const bitmapFile = resolve('build/wizardry7/bitmaps.json');
if (existsSync(bitmapFile)) {
  const want = JSON.parse(readFileSync(bitmapFile, 'utf8')) as {
    pieces: Array<[number, number, number, number, number, string]>;
    views: Array<[number, number, number, number, number, number, number, string]>;
    failed: number;
  };
  const bits = resolve(data, 'res/bits');
  const folders = new Map<string, Array<Bitmap | undefined>>();
  const folder = (name: string): Array<Bitmap | undefined> => {
    let images = folders.get(name);
    if (!images) {
      folders.set(name, (images = []));
      const dir = resolve(bits, readdirSync(bits).find((d) => d.toUpperCase() === name)!);
      for (const f of readdirSync(dir)) {
        const n = /^(\d+)\.bmp$/i.exec(f)?.[1];
        if (n !== undefined) images[Number(n)] = parseBitmap(read(resolve(dir, f)));
      }
    }
    return images;
  };
  const gold = (level: number): ViewAssets => {
    const { art } = setup(level);
    const own: NonNullable<ViewAssets['bitmaps']>['sets'] = [];
    for (const [slot, name] of Object.entries(program.loads[levelType(exe, level).type]!.sets)) {
      own[Number(slot)] = { images: folder(name), kind: bitmapKind(program.bitmaps, art.sets[Number(slot)]!.images.length, Number(slot)) };
    }
    return { ...art, bitmaps: { rules: program.bitmaps, sets: own } };
  };
  const pattern = Uint8Array.from({ length: 640 * 400 }, (_, i) => (i * 7) & 0xff);
  const hash = (ops: DrawOp[], art: ViewAssets): string => sha(drawView(ops, art, pattern.slice())).slice(0, 20);
  let same = 0, old = 0;
  const bad = new Map<string, number>();
  for (const [level, slot, src, mode, placement, h] of want.pieces) {
    const art = gold(level);
    const ops: DrawOp[] = [[1, slot, src, mode, placement]];
    if (hash(ops, art) === h) same++;
    else {
      const key = `slot ${slot} ${program.loads[levelType(exe, level).type]!.sets[slot]} ${placement === -1 ? 'alone' : 'pair'}`;
      bad.set(key, (bad.get(key) ?? 0) + 1);
    }
    if (hash(ops, { ...art, bitmaps: undefined }) === h) old++;
  }
  console.log(`bitmap pieces: ${same} of ${want.pieces.length} equal (control, .VGA art: ${old})`);
  if (bad.size) console.log(`  different: ${[...bad].map(([k, n]) => `${k} ${n}`).join('; ')}`);
  let views = 0, plain = 0;
  for (const [level, x, y, facing, time, phase, rand, h] of want.views) {
    const art = gold(level);
    const ops = walkView(pose(level, x, y, facing, { time, phase, random: () => rand }));
    if (hash(ops, art) === h) views++;
    if (hash(ops, { ...art, bitmaps: undefined }) === h) plain++;
  }
  console.log(`bitmap views: ${views} of ${want.views.length} equal (${want.failed} cases without verdict; control, .VGA art: ${plain})`);
  failures += want.pieces.length - same + want.views.length - views;
}

process.exit(failures === 0 && equal === edges ? 0 : 1);

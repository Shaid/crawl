/**
 * The 3D view on live memory (game-rules 21): runs the case sets of `live-view.ts` through the game's view renderer (`oracle.py live`, Unicorn) and
 * the remake's, reports the pixel agreement and the null controls, and writes the vectors: the full set to the gitignored `generated/`, the
 * committed subset to `oracle/liveview-vectors.json` (`--commit`). A vector holds the case and the hash of the game's viewport only; entity cases
 * hold the slot, not the edits (the test recomputes them from the engine).
 *
 *   npx tsx tools/wizardry6/oracle/live-view-gen.ts [--synth N] [--seed S] [--per-level N] [--commit]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadIndexedBank, loadSlots } from '../render-through-dungeon';
import { DATA, VIEW_BYTES, casePlanes, doorCases, entityCases, entityVisits, engineViewPlanes, hashView, levelBase, renderCase, synthCases, torchCases, type LiveCase } from './live-view';

const arg = (k: string, d: number): number => { const i = process.argv.indexOf(k); return i < 0 ? d : Number(process.argv[i + 1]); };
const ORACLE = resolve('tools/wizardry6/oracle/oracle.py');
export function findPython(): string | null {
  for (const py of [process.env.W6_ORACLE_PYTHON, resolve('tools/wizardry6/oracle/.venv/bin/python'), 'python3']) {
    if (py && spawnSync(py, ['-c', 'import unicorn, numpy'], { stdio: 'ignore' }).status === 0) return py;
  }
  return null;
}
export function runLive(python: string, cases: readonly LiveCase[]): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'w6-live-'));
  try {
    const inPath = join(dir, 'in.json'), outPath = join(dir, 'out');
    writeFileSync(inPath, JSON.stringify(cases.map(c => ({ level: c.level, x: c.x, y: c.y, f: c.f, edits: c.edits ?? [], torch: c.torch ?? 0, door: c.door ?? 0 }))));
    execFileSync(python, [ORACLE, 'live', inPath, outPath], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, W6_DATA: DATA } });
    return readFileSync(outPath);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1]?.endsWith('live-view-gen.ts')) {
  const python = findPython();
  if (!python) throw new Error('no Python with unicorn + numpy (oracle/README.md)');
  const slots = loadSlots(), bank = loadIndexedBank();
  const visits = entityVisits();
  const ent: LiveCase[] = [];
  for (const v of visits) for (const c of entityCases(v)) ent.push({ ...c, edits: v.edits });
  const kinds = visits.reduce<Record<number, number>>((a, v) => { a[v.kind] = (a[v.kind] ?? 0) + 1; return a; }, {});
  // the engine's view planes are the planes the case renders (the shell draws viewPlanes(st))
  let enginePlanesDiffer = 0;
  for (const v of visits) if (JSON.stringify(engineViewPlanes(v)) !== JSON.stringify(casePlanes({ cls: 'entity', level: v.level, x: 0, y: 0, f: 0 }, v.edits))) enginePlanesDiffer++;
  const sets: Record<string, LiveCase[]> = {
    synth: synthCases(arg('--seed', 16), arg('--synth', 600)),
    door: doorCases(arg('--per-level', 20)),
    // poses where the remake's frame 1 differs from frame 0 (a torch lane drawn), so the class tests the frame; the oracle still decides
    torch: torchCases(4 * arg('--per-level', 20)).filter(c => hashView(renderCase(c, slots, bank)) !== hashView(renderCase(c, slots, bank, { torch: 0 }))).filter((_, i) => i % 4 === 0),
    entity: ent,
  };
  const report: Record<string, unknown> = { entityVisits: visits.length, entityKinds: kinds, enginePlanesDiffer };
  const full: Array<LiveCase & { hash: string }> = [];
  for (const [name, cases] of Object.entries(sets)) {
    const game = Buffer.alloc(0) as Buffer;
    const chunks: Buffer[] = [];
    for (let i = 0; i < cases.length; i += 400) chunks.push(runLive(python, cases.slice(i, i + 400)));
    const g = Buffer.concat([game, ...chunks]);
    if (g.length !== cases.length * VIEW_BYTES) throw new Error(`${name}: oracle wrote ${g.length} bytes`);
    let same = 0, nullStatic = 0, nullFrames = 0, visible = 0;
    const bad: string[] = [];
    cases.forEach((c, i) => {
      const gv = g.subarray(i * VIEW_BYTES, (i + 1) * VIEW_BYTES), h = hashView(gv), mine = renderCase(c, slots, bank);
      if (hashView(mine) === h) same++; else if (bad.length < 12) bad.push(`L${c.level} (${c.x},${c.y}) f${c.f} t${c.torch} d${c.door} ${JSON.stringify(c.edits ?? []).slice(0, 120)}`);
      // null controls: the level file's planes (edits ignored), frames 0
      const st = hashView(renderCase(c, slots, bank, { planes: levelBase(c.level).planes }));
      if (st !== h) { nullStatic++; }
      if (c.torch || c.door) { visible++; if (hashView(renderCase(c, slots, bank, { torch: 0, door: 0 })) !== h) nullFrames++; }
      const { edits, ...rest } = c;
      full.push({ ...rest, ...(c.cls === 'entity' ? {} : { edits }), hash: h });
    });
    report[name] = { cases: cases.length, same, staticPlanesDiffer: nullStatic, withFrames: visible, framesZeroDiffer: nullFrames, mismatches: bad };
  }
  console.log(JSON.stringify(report, null, 1));
  const gen = resolve('tools/wizardry6/oracle/generated');
  mkdirSync(gen, { recursive: true });
  writeFileSync(join(gen, 'liveview-full.json'), JSON.stringify(full));
  if (process.argv.includes('--commit')) {
    // committed subset: 160 synthetic, 40 door, 40 torch (spread over the levels), two poses of every entity slot
    const by = (cls: string, n: number) => { const a = full.filter(c => c.cls === cls), step = Math.max(1, a.length / n); return Array.from({ length: Math.min(n, a.length) }, (_, i) => a[Math.floor(i * step)]!); };
    const ent = full.filter(c => c.cls === 'entity'), perSlot = new Map<string, number>();
    const entSub = ent.filter(c => { const k = `${c.level}:${c.slot}`, n = perSlot.get(k) ?? 0; perSlot.set(k, n + 1); return n < 2; });
    const sub = [...by('synth', 160), ...by('door', 40), ...by('torch', 40), ...entSub];
    writeFileSync(resolve('tools/wizardry6/oracle/liveview-vectors.json'), JSON.stringify({ note: 'game-rules 21: oracle.py live hashes (sha256/96 of the 176x112 viewport) of the retail renderer; entity cases are recomputed from the engine', vectors: sub }));
    console.log(`committed ${sub.length} vectors`);
  }
}

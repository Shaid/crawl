/**
 * Run-time rule phase A1 for MM1 on MM2 (`rt-port-m1m2-art-cache`; docs/remake-runtime-interpreter-inventory.md G4-G6, retired 2026-12-13).
 *
 * 1. Guard: the mode's shell entry (tools/mm1-on-mm2/shell-entry.ts, with its dynamically imported view) reaches no CPU core and no console renderer. CPU
 *    cores: the 6502 (tools/mm1/nes/cpu.ts), the 65816 (tools/wizardry6/snes/oracle/cpu65816.ts), the 8086 (tools/mm1/x86.ts), the 68000 (tools/mm2/m68k.ts,
 *    cpu.ts, remake/screenrun.ts). Console renderers: every module under tools/mm1/nes/ and tools/mm2/snes/, and the mode's tooling modules art-console.ts /
 *    art-extract-lib.ts. The only allowed importer of a core is gate-run.ts (G1, the gates by reference on the 8086). The list may only shrink.
 * 2. The extracted files equal the in-memory renderers: a sample of pictures and view poses is extracted to a temporary directory, read back through the
 *    index the play path reads (art-assets.ts `viewFrame` / `frameCell`) and compared byte for byte with art-console.ts's output. Skipped without data/.
 */
import { describe, it, expect, beforeEach } from 'vitest';

// Yield a macrotask before each test: long synchronous renders otherwise starve the worker's RPC
// (vitest 'Timeout calling onTaskUpdate').
beforeEach(() => new Promise<void>(r => setImmediate(r)));
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { jobOf, extract, viewRenderer, extractViewSet, readPng, cutFrame } from '../art-extract-lib';
import { nesMonsterPicture, jpMonsterPicture, nesAreaOf } from '../art-console';
import { nesRom, jpRom, eurRom } from '../art-node';
import { haveBoth, builtWorld } from '../node-files';
import { viewFrame, frameCell, poseIndex, fnv, screenMap, parseIndex, viewKey, pictureKey, sheetSize, POSES } from '../art-assets';
import { ART_AREA, ART_MONSTER, ART_EGA, ART_NES, ART_JP, ART_SNES, JP_VIEW, nesOf, jpOf, type ArtRow } from '../art';
import { ART_ROWS } from '../tables/art';

const ROOT = resolve(__dirname, '../../..');
const CORES = ['tools/mm1/nes/cpu.ts', 'tools/wizardry6/snes/oracle/cpu65816.ts', 'tools/mm1/x86.ts', 'tools/mm2/m68k.ts', 'tools/mm2/cpu.ts', 'tools/mm2/remake/screenrun.ts'];
const RUNNER_DIRS = ['tools/mm1/nes/', 'tools/mm2/snes/'];
const RUNNERS = ['tools/mm1-on-mm2/art-console.ts', 'tools/mm1-on-mm2/art-extract-lib.ts', 'tools/mm1-on-mm2/art-extract.ts', 'tools/mm1-on-mm2/art-review.ts'];
/** module -> the m1m2 exceptions it still runs original code for */
const ALLOWED: Record<string, string[]> = { 'tools/mm1-on-mm2/gate-run.ts': ['G1'] };

/** value imports, re-exports and dynamic `import('...')` (`import type` left out), relative ones resolved (as the MM1 / MM2 guards) */
function imports(file: string): string[] {
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out: string[] = [];
  const re = /(?:(?:^|;|\n)\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?|import\s*\(\s*)['"]([^'"]+)['"]/g;
  for (let m; (m = re.exec(src));) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    let p = resolve(dirname(file), spec);
    if (!/\.(ts|js|json)$/.test(p)) p = existsSync(p + '.ts') ? p + '.ts' : resolve(p, 'index.ts');
    out.push(p);
  }
  return out;
}
const rel = (f: string) => f.slice(ROOT.length + 1);
function walk(from: string): { seen: Set<string>; coreImporters: Set<string> } {
  const cores = new Set(CORES.map(f => resolve(ROOT, f)));
  const seen = new Set<string>(), coreImporters = new Set<string>(), todo = [resolve(ROOT, from)];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f) || !f.endsWith('.ts') || !existsSync(f)) continue;
    seen.add(f);
    for (const t of imports(f)) { if (cores.has(t) && !cores.has(f)) coreImporters.add(rel(f)); todo.push(t); }
  }
  return { seen, coreImporters };
}
const runnersIn = (seen: Set<string>) => [...seen].map(rel).filter(f => RUNNER_DIRS.some(d => f.startsWith(d)) || RUNNERS.includes(f)).sort();

describe('run-time rule A1: the mode\'s play path reaches no console core or renderer', () => {
  it('shell entry -> view: only gate-run.ts (G1) imports a CPU core; no console renderer module at all', () => {
    const { seen, coreImporters } = walk('tools/mm1-on-mm2/shell-entry.ts');
    expect(seen.has(resolve(ROOT, 'tools/mm1-on-mm2/view.ts'))).toBe(true);   // the walk follows the entry's dynamic view import
    expect(seen.has(resolve(ROOT, 'tools/mm1-on-mm2/art-assets.ts'))).toBe(true);
    expect(seen.has(resolve(ROOT, 'tools/mm-classic/mm2/view.ts'))).toBe(true);
    expect([...coreImporters].sort()).toEqual(Object.keys(ALLOWED).sort());
    expect([...new Set(Object.values(ALLOWED).flat())]).toEqual(['G1']);
    expect(runnersIn(seen)).toEqual([]);
  });
  it('the same from the shell registry: no console renderer in the whole shell graph', () => {
    expect(runnersIn(walk('tools/remake/engines.ts').seen)).toEqual([]);
  });
  it('the play modules of the art reach no 6502 / 65816 core and no renderer; their only core importer is gate-run.ts (through world.ts)', () => {
    for (const f of ['tools/mm1-on-mm2/view.ts', 'tools/mm1-on-mm2/art-pictures.ts', 'tools/mm1-on-mm2/art-assets.ts', 'tools/mm1-on-mm2/art.ts']) {
      const { seen, coreImporters } = walk(f);
      expect(['tools/mm1/nes/cpu.ts', 'tools/wizardry6/snes/oracle/cpu65816.ts'].filter(c => seen.has(resolve(ROOT, c))), f).toEqual([]);
      expect([...coreImporters], f).toEqual(['tools/mm1-on-mm2/gate-run.ts']);
      expect(runnersIn(seen), f).toEqual([]);
    }
  });
  it('null controls: the tooling modules are seen as reaching the cores and the renderers', () => {
    const c = walk('tools/mm1-on-mm2/art-console.ts');
    expect(c.coreImporters.has('tools/mm1/nes/firstperson.ts')).toBe(true);
    expect(c.coreImporters.has('tools/mm2/snes/jppictures.ts')).toBe(true);
    expect(runnersIn(walk('tools/mm1-on-mm2/art-extract.ts').seen)).toContain('tools/mm2/snes/eurview.ts');
    expect(imports(resolve(ROOT, 'tools/mm1-on-mm2/gate-run.ts'))).toContain(resolve(ROOT, 'tools/mm1/x86.ts'));
  });
});

describe('art-assets: index arithmetic and the extraction job', () => {
  it('pose index, frame cells and sheet sizes', () => {
    expect(poseIndex(0, 0, 0)).toBe(0);
    expect(poseIndex(15, 15, 3)).toBe(POSES - 1);
    expect(poseIndex(1, 2, 3)).toBe((2 * 16 + 1) * 4 + 3);
    const v = { w: 10, h: 7, per: 64, cols: 8 };
    expect(frameCell(v, 0)).toEqual({ sheet: 0, x: 0, y: 0 });
    expect(frameCell(v, 9)).toEqual({ sheet: 0, x: 10, y: 7 });
    expect(frameCell(v, 64 + 3)).toEqual({ sheet: 1, x: 30, y: 0 });
    expect(sheetSize(v, 3)).toEqual({ w: 30, h: 7 });
    expect(sheetSize(v, 64)).toEqual({ w: 80, h: 56 });
  });
  it('viewFrame: -1 for a missing screen or pose, and for a map the frames were not drawn on (null control: the right map)', () => {
    const fr = new Array<number>(POSES).fill(-1); fr[poseIndex(2, 3, 1)] = 5;
    const set = { w: 1, h: 1, per: 64, cols: 8, sheets: ['a.png'], frames: 6, screens: { '4': fr }, maps: { '4': 'abcd0123' } };
    expect(viewFrame(set, 4, 2, 3, 1, () => 'abcd0123')).toBe(5);
    expect(viewFrame(set, 4, 2, 3, 1, () => 'ffffffff')).toBe(-1);
    expect(viewFrame(set, 4, 2, 3, 1)).toBe(-1);
    expect(viewFrame(set, 4, 2, 3, 2, () => 'abcd0123')).toBe(-1);
    expect(viewFrame(set, 5, 2, 3, 1, () => 'abcd0123')).toBe(-1);
    expect(viewFrame({ ...set, maps: undefined }, 4, 2, 3, 1)).toBe(5);
    expect(fnv(new Uint8Array(0))).toBe('811c9dc5');
    expect(parseIndex({ version: 0, pictures: {}, views: {} })).toBeNull();
  });
  it('keys follow the pick words; the job holds reviewed NES / JP / SNES picks only (null control: unreviewed and EGA / MM2 picks give nothing)', () => {
    expect(viewKey('nes', 0)).toBe('nes'); expect(viewKey('snes', 5)).toBe('eu5'); expect(viewKey('jp', JP_VIEW + 2)).toBe('jpv2');
    expect(pictureKey('nes', 12)).toBe('nes12'); expect(pictureKey('jp', 243)).toBe('jp243');
    const rows: ArtRow[] = [
      { kind: ART_MONSTER, index: 0, cand: [2], why: [0], nes: [5], jp: [243], snes: [], pick: ART_NES + 5, reviewed: true },
      { kind: ART_MONSTER, index: 1, cand: [2], why: [0], nes: [6], jp: [244], snes: [], pick: ART_JP + 244, reviewed: true },
      { kind: ART_MONSTER, index: 2, cand: [2], why: [0], nes: [7], jp: [], snes: [], pick: ART_NES + 7, reviewed: false },
      { kind: ART_MONSTER, index: 3, cand: [2], why: [0], nes: [8], jp: [], snes: [], pick: 2, reviewed: true },
      { kind: ART_AREA, index: 1, cand: [2], why: [1], nes: [0], jp: [JP_VIEW], snes: [1], pick: ART_SNES + 1, reviewed: true },
      { kind: ART_AREA, index: 0, cand: [1], why: [1], nes: [0], jp: [], snes: [], pick: ART_EGA, reviewed: true },
    ];
    const j = jobOf(rows);
    expect(j.pictures).toEqual(['jp244', 'nes5']);
    expect(j.views.map(v => v.key)).toEqual(['eu1']);
    expect(j.views[0].screens.length).toBeGreaterThan(0);
    const all = jobOf(rows, true);
    expect(all.pictures).toEqual(['jp243', 'jp244', 'nes5', 'nes6', 'nes7', 'nes8']);
    expect(all.views.map(v => v.key).sort()).toEqual(['eu1', 'jpv0', 'nes']);
  });
});

const nes = nesRom(), jp = jpRom(), eur = eurRom();
describe.skipIf(!nes || !jp || !eur || !haveBoth())('extracted files equal the renderers (user ROMs under data/)', () => {
  const rows = ART_ROWS as readonly ArtRow[];
  it('monster pictures: a sample of NES and JP candidates through extract() and index.json', () => {
    const nesIds = [...new Set(rows.flatMap(r => nesOf(r)))].slice(0, 3), jpVals = [...new Set(rows.filter(r => r.kind === ART_MONSTER).flatMap(r => jpOf(r)))].slice(0, 3);
    const dir = mkdtempSync(join(tmpdir(), 'm1m2-art-'));
    try {
      const idx = extract({ pictures: [...nesIds.map(v => `nes${v}`), ...jpVals.map(v => `jp${v}`)], views: [] }, { nes, jp, eur }, new Uint8Array(0), dir);
      const back = parseIndex(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')))!;
      expect(back).toEqual(idx);
      for (const v of nesIds) expect(readPng(readFileSync(join(dir, back.pictures[`nes${v}`])))).toEqual(nesMonsterPicture(nes!, v));
      for (const v of jpVals) expect(readPng(readFileSync(join(dir, back.pictures[`jp${v}`])))).toEqual(jpMonsterPicture(jp!, v));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);
  let map0: Uint8Array | null = null;
  const nesScreen = [...Array(55).keys()].find(s => nesAreaOf(s) >= 0)!;
  // SNES sample: all four facings of 4 squares spread over the screen (the 65816 harness runs take ~0.5-2 s a pose under vitest); NES: every pose
  const SQUARES = [[0, 1], [5, 4], [10, 7], [15, 10]];
  const sample = (x: number, y: number) => SQUARES.some(([a, b]) => a === x && b === y);
  for (const [key, s] of [['nes', nesScreen], ['eu1', 3], ['jpv1', 3]] as const) {
    it(`views ${key}: one screen (${key === 'nes' ? 'every pose' : '16 sample poses'}) read back through viewFrame / frameCell equals the renderer`, () => {
      const map = (map0 ??= builtWorld().map);
      const dir = mkdtempSync(join(tmpdir(), 'm1m2-art-'));
      try {
        const r = viewRenderer(key, { nes, jp, eur }, map)!;
        const set = extractViewSet(key, [s], r, map, dir, undefined, key === 'nes' ? undefined : sample)!;
        expect(!!set.maps, key).toBe(key !== 'nes');
        expect(set.screens[String(s)].every((f, i) => (key !== 'nes' && !sample((i >> 2) & 15, i >> 6)) ? f === -1 : f >= 0 && f < set.frames), key).toBe(true);
        const sheets = set.sheets.map(f => readPng(readFileSync(join(dir, f))));
        for (const [x, y] of SQUARES) for (let f = 0; f < 4; f++) {
          const fr = viewFrame(set, s, x, y, f, () => fnv(screenMap(map, s)));
          expect(fr, `${key} ${s} ${x} ${y} ${f}`).toBeGreaterThanOrEqual(0);
          const c = frameCell(set, fr);
          expect(cutFrame(sheets[c.sheet], set, fr), `${key} ${s} ${x} ${y} ${f}`).toEqual(r.render(s, x, y, f));
        }
        if (key === 'nes') expect(set.frames).toBeLessThan(POSES);   // the dedup keeps one copy of a repeated picture
        // null control: another screen's map is refused for the SNES sets
        if (set.maps) expect(viewFrame(set, s, 0, 1, 0, () => fnv(screenMap(map, s + 1)))).toBe(-1);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }, 900_000);
  }
});

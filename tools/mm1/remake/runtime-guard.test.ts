/**
 * The run-time rule (docs/remake-architecture.md "Original code at run time"; inventory docs/remake-runtime-interpreter-inventory.md, MM1 X1-X6): the shell's
 * import graph, from the registry tools/remake/engines.ts down through every title's entry and its dynamically imported views, may reach the MM1 8086 interpreter
 * (`tools/mm1/x86.ts`) only through the modules listed in `ALLOWED`, each with the exception ids that still need it. The list may only shrink: a new importer
 * fails, and an entry whose module no longer imports the interpreter fails too (remove it, update the inventory).
 * Retired 2026-12-08 (P1, P2 first subset): X5 (`egaSetup` / `startUp`, tools/mm1/screen.ts; image.ts no longer imports x86.ts), X2 (`loadtype` with `getshape`),
 * X3 (the `loadnext` message and `resfrinn`), and `draw` 0xF45 up to `stclr` with `plot` / `getod` and the text layer it uses (X1 narrowed: the engine runs `draw`
 * as a port and hands over at `stclr`). X6 (delay clock) was never a run-time use: `delay-clock.ts` imports nothing. The oracle-only interpreter runs of
 * `ovr.ts` moved to `ovr-run.ts` (tests only).
 * X1 narrowed again 2026-12-08 (P2 rest, P3 battle screen): its runs install the screen ports (`screen-ports.ts`); MM1-on-MM2's `art-pictures.ts` calls the
 * `monstpix` port and no longer imports runtime.ts.
 * X4 retired 2026-12-08 (`rt-port-mm1-sound`): the PC-speaker player no longer runs in play; `sound.ts` models it from the clip index (tools/mm1/sound-extract.ts records the
 * clips offline with `sound-image.ts`, which only tests and the extractor import).
 * Left: X1 (`runtime.ts`: `special` 0xD2E for the gate handlers, DEMON and the handlers / miss paths the generated code does not hold, 2026-12-12) and MM1-on-MM2's G1 (`gate-run.ts`).
 * Type-only imports (`import type`, used by engine.ts and video.ts) are not run-time uses and are left out.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const INTERPRETER = ['tools/mm1/x86.ts'];
/** module -> the exceptions it still runs original code for */
const ALLOWED: Record<string, string[]> = {
  'tools/mm1/remake/runtime.ts': ['X1'],
  'tools/mm1-on-mm2/gate-run.ts': ['G1'],
};

/** value imports, re-exports and dynamic `import('...')` of a module (`import type` left out), relative ones resolved */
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
function importers(from: string): { seen: Set<string>; hits: Set<string> } {
  const interp = new Set(INTERPRETER.map(f => resolve(ROOT, f)));
  const seen = new Set<string>(), hits = new Set<string>(), todo = [resolve(ROOT, from)];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f) || !f.endsWith('.ts') || !existsSync(f)) continue;
    seen.add(f);
    for (const t of imports(f)) { if (interp.has(t) && !interp.has(f)) hits.add(f.slice(ROOT.length + 1)); todo.push(t); }
  }
  return { seen, hits };
}

describe('run-time rule: who may still reach the MM1 interpreter', () => {
  it('exactly the listed exceptions, no new importer', () => {
    const { seen, hits } = importers('tools/remake/engines.ts');
    expect(seen.has(resolve(ROOT, 'tools/mm1/remake/engine.ts'))).toBe(true);
    expect(seen.has(resolve(ROOT, 'tools/mm-classic/mm1/view.ts')) || seen.has(resolve(ROOT, 'tools/mm-classic/mm1/presenter.ts'))).toBe(true);
    expect([...hits].sort()).toEqual(Object.keys(ALLOWED).sort());
    expect([...new Set(Object.values(ALLOWED).flat())].sort()).toEqual(['G1', 'X1']);
  });
  it('the retired sites\' modules reach no interpreter module at all', () => {
    for (const f of ['tools/mm1/screen.ts', 'tools/mm1/remake/image.ts', 'tools/mm1/remake/delay-clock.ts', 'tools/mm1/remake/video.ts', 'tools/mm1/ovr.ts', 'tools/mm1/remake/sound.ts', 'tools/mm1/remake/clip-player.ts']) {
      const { seen } = importers(f);
      expect(INTERPRETER.filter(i => seen.has(resolve(ROOT, i))), f).toEqual([]);
    }
    expect(imports(resolve(ROOT, 'tools/mm1/remake/engine.ts')).filter(t => t === resolve(ROOT, 'tools/mm1/x86.ts'))).toEqual([]);
  });
  it('the oracle-only sound player is never in the shell graph', () => {
    const { seen } = importers('tools/remake/engines.ts');
    expect(seen.has(resolve(ROOT, 'tools/mm1/remake/sound-image.ts'))).toBe(false);
    expect(seen.has(resolve(ROOT, 'tools/mm1/remake/sound.ts'))).toBe(true);
    expect(importers('tools/mm1/remake/sound-image.ts').hits.has('tools/mm1/remake/sound-image.ts')).toBe(true);   // null control
  });
  it('null controls: a value import is seen, a type import is not', () => {
    expect(imports(resolve(ROOT, 'tools/mm1/ovr-run.ts'))).toContain(resolve(ROOT, 'tools/mm1/x86.ts'));
    expect(importers('tools/mm1/ovr-run.ts').hits.has('tools/mm1/ovr-run.ts')).toBe(true);
    expect(imports(resolve(ROOT, 'tools/mm1/remake/video.ts'))).not.toContain(resolve(ROOT, 'tools/mm1/x86.ts'));
  });
});

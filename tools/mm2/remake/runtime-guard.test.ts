/**
 * The run-time rule (docs/remake-architecture.md "Original code at run time"; inventory docs/remake-runtime-interpreter-inventory.md): the shell's import graph,
 * from the registry tools/remake/engines.ts down through every title's entry and its dynamically imported views, may reach the MM2 68000 interpreter
 * (`m68k.ts`, `cpu.ts`, `remake/screenrun.ts`) only through the modules listed in `ALLOWED`, each with the inventory's exception ids that still need it.
 * The list may only shrink: a new importer fails, and an entry whose module no longer imports the interpreter fails too (remove it, update the inventory).
 * Retired 2026-12-08: R2 (typed-number reader, `numline.ts`), R3 (`retreat`, rules16), R6-R8 (game-over window and message lines, `lines.ts`), R9 (the
 * sheet's wait sites: `sheet-wait.ts` reads them from the engine, which records them; ported commands name their waits, `remake/explore-run.ts`).
 * R1 narrowed (M3, parts 1-4): C, E, D, the character sheet and the non-combat spell dispatcher CODE+0xCD90 with its 41 handlers run as ports (`tools/mm2/explore.ts`,
 * `sheet.ts`, `ncspells.ts` over `textlayer.ts`); R1 now covers M alone (CODE+0x223A: the M command, and Location's M screen the ported dispatcher hands to the
 * interpreter through `screenrun.ts` `runSub`, from engine.ts).
 * Retired 2026-12-08 (M4): R4, the opcode 0x0E service screens (`tools/mm2/services.ts` + `svc-*.ts`, run by `remake/service-run.ts`), and with it R10 (the item
 * page hooks of `cpu.ts` `ITEM_SITES`: no interpreter run left at run time reads an items.dat record; the hooks stay for oracle runs).
 * Retired 2026-12-08 (M5): R5, the view redraw CODE+0x53A0 (`tools/mm2/viewdraw.ts`, also inside a service's cleanup), and R1, M CODE+0x223A with Location's M
 * screen (`tools/mm2/automap.ts`). MM2's list is empty: engine.ts imports no interpreter module; `m68k.ts`, `cpu.ts` and `screenrun.ts` are test / oracle modules.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const INTERPRETER = ['tools/mm2/m68k.ts', 'tools/mm2/cpu.ts', 'tools/mm2/remake/screenrun.ts'];
/** module -> the exceptions it still runs original code for (none left for MM2 since M5) */
const ALLOWED: Record<string, string[]> = {};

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
/** every module reachable from `from` that imports an interpreter module directly (interpreter modules themselves left out) */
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

describe('run-time rule: who may still reach the MM2 interpreter', () => {
  it('exactly the listed exceptions (none), no new importer', () => {
    const { seen, hits } = importers('tools/remake/engines.ts');
    expect(seen.has(resolve(ROOT, 'tools/mm-classic/mm2/view.ts'))).toBe(true);   // the walk follows the dynamic view imports
    expect(seen.has(resolve(ROOT, 'tools/mm2/remake/lines.ts'))).toBe(true);
    expect([...hits].sort()).toEqual(Object.keys(ALLOWED).sort());
    expect([...new Set(Object.values(ALLOWED).flat())].sort()).toEqual([]);
  });
  it('the retired sites\' ports reach no interpreter module at all; the views that replay their drawing import none directly', () => {
    for (const f of ['tools/mm2/numline.ts', 'tools/mm2/rules16.ts', 'tools/mm2/remake/lines.ts', 'tools/mm2/gfx-pages.ts', 'tools/mm2/textlayer.ts', 'tools/mm2/explore.ts', 'tools/mm2/sheet.ts', 'tools/mm2/ncspells.ts', 'tools/mm2/remake/explore-run.ts', 'tools/mm2/services.ts', 'tools/mm2/svc-common.ts', 'tools/mm2/remake/service-run.ts', 'tools/mm2/viewdraw.ts', 'tools/mm2/automap.ts', 'tools/mm2/remake/engine.ts', 'tools/mm-classic/mm2/view.ts', 'tools/mm1-on-mm2/view.ts']) {
      const { seen } = importers(f);
      expect(INTERPRETER.filter(i => seen.has(resolve(ROOT, i))), f).toEqual([]);
    }
    for (const f of ['tools/mm-classic/mm2/screens.ts', 'tools/mm-classic/mm2/remaster.ts', 'tools/mm-classic/mm2/sheet-wait.ts'])
      expect(imports(resolve(ROOT, f)).filter(t => INTERPRETER.some(i => resolve(ROOT, i) === t)), f).toEqual([]);
  });
  it('null control: a module that runs the interpreter is seen (the oracle helpers: screenrun.ts imports cpu.ts; a test that imports it is a hit)', () => {
    expect(imports(resolve(ROOT, 'tools/mm2/remake/screenrun.ts'))).toContain(resolve(ROOT, 'tools/mm2/cpu.ts'));
    expect(importers('tools/mm2/remake/explore-port.test.ts').hits.has('tools/mm2/remake/explore-port.test.ts')).toBe(true);
  });
});

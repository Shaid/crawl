/**
 * The boundary of the shared UI layer (docs/remake-game-view-plan.md section 4): `tools/remake-ui/` knows no game, and no game's rules know it. Every import is looked at,
 * type-only ones too.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');
const UI = resolve(ROOT, 'tools/remake-ui');
const files = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = resolve(dir, f); return f === 'node_modules' || f.startsWith('.') ? [] : statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
const isTest = (f: string) => /\.test\.ts$|\/__tests__\//.test(f);

const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** every module a source names: import / export ... from, import type, bare imports, import('...') (also in a type), require */
function specs(src: string): string[] {
  const out: string[] = [], re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"\n]+)['"]/g;
  for (let m; (m = re.exec(code(src)));) out.push(m[1]);
  return out;
}
/** imports of a file under tools/remake-ui that leave it */
const outside = (file: string, src: string) => specs(src).filter(s => !s.startsWith('.') || !(resolve(dirname(file), s) + '/').startsWith(UI + '/'));
/** true when `src` (at `file`) imports the shared layer */
const usesUi = (file: string, src: string) => specs(src).some(s => s.startsWith('.') ? (resolve(dirname(file), s) + '/').startsWith(UI + '/') : s.includes('remake-ui'));
const titleNamed = (src: string) => /['"`](blackcrypt|mm1|mm2|mm3|wizardry6|w6|bc)['"`]/.exec(code(src))?.[1] ?? null;

describe('the shared UI layer\'s boundary', () => {
  const mine = files(UI).filter(f => !isTest(f)), read = (f: string) => readFileSync(f, 'utf8');
  it('every module of tools/remake-ui imports only tools/remake-ui (no game, no shell, no node:, no package)', () => {
    expect(mine.length).toBeGreaterThan(3);
    expect(mine.flatMap(f => outside(f, read(f)).map(s => `${relative(ROOT, f)} -> ${s}`))).toEqual([]);
    expect(specs(read(resolve(UI, 'model.ts')))).toEqual([]);   // the model imports nothing at all
  });
  it('no shared screen names a title', () => {
    expect(mine.filter(f => f.includes('/screens/')).flatMap(f => (titleNamed(read(f)) ? [`${relative(ROOT, f)}: ${titleNamed(read(f))}`] : []))).toEqual([]);
  });
  it('no engine and no rules module imports it, and neither does the shell', () => {
    const tools = files(resolve(ROOT, 'tools')).filter(f => !isTest(f) && !f.startsWith(UI + '/'));
    const rules = tools.filter(f => /\/rules[^/]*\.ts$|\/remake\/engine\.ts$|\/bc-sim\.ts$/.test(f)), shell = tools.filter(f => dirname(f) === resolve(ROOT, 'tools/remake'));
    expect(rules.length).toBeGreaterThan(20); expect(shell.length).toBeGreaterThan(5);
    expect(existsSync(resolve(ROOT, 'tools/blackcrypt/bc-sim.ts'))).toBe(true);
    expect([...rules, ...shell].filter(f => usesUi(f, read(f))).map(f => relative(ROOT, f))).toEqual([]);
  });
  it('NULL CONTROL: the checks report a forbidden import of every form, and a named title', () => {
    const at = resolve(UI, 'screens/x.ts');
    const src = "import type { A } from '../../mm2/remake/engine';\nimport { b } from '../model';\nexport * from 'node:fs';\nimport '@seer-project/dungeon';\ntype T = import('../../remake/registry').R;\nconst q = await import('../../walker/mount');\n// import x from '../../ignored';";
    expect(outside(at, src)).toEqual(['../../mm2/remake/engine', 'node:fs', '@seer-project/dungeon', '../../remake/registry', '../../walker/mount']);
    expect(titleNamed("if (v.title === 'blackcrypt') {}")).toBe('blackcrypt');
    expect(usesUi(resolve(ROOT, 'tools/mm2/rules.ts'), "import type { X } from '../remake-ui/model';")).toBe(true);
    expect(usesUi(resolve(ROOT, 'tools/remake/shell.ts'), "import { X } from './registry';")).toBe(false);
  });
});

/**
 * The generated special-cell handlers (handlers/*.ts, gen-handlers.ts; `rt-port-mm1-overlays`, inventory phase P5):
 * - `literals`: what a generated file may hold (the user's decision: control flow only, every game value read at run time from the loaded overlay). Checked on
 *   the TypeScript syntax tree of every generated file, with null controls:
 *   no string, template or regular-expression literal except an import's module name; every numeric literal is one of
 *   (a) a code offset (hex, OVR_CODE..0xFFFF) as a case label, a jump target (`pc = ...`), a segment's offset (`$.n` argument 1), an operand's offset
 *       (`$.ib` / `$.iw` / `$.ix`), a return address (`$.push`, `$.s` argument 2) or an element of the HANDLERS / DISPATCHER / MISS / GATE_EXITS / DEAD_RETURNS lists;
 *   (b) an MM.EXE helper's entry (ovr-rt.ts `EXT` or a screen port), only as `$.x` / `$.s` argument 1;
 *   (c) an instruction count (decimal, < 4096), only as `$.n` argument 2;
 *   (d) a structural index (decimal): a register 0..7 (`g8` `g16` `p8` `p16`), a ModRM base 0..7 (`ea` `eb`), an ALU operation 0..7 (`a8` `a16`), a shift
 *       kind 0..7 (`s1_8` `s1_16` `sc8` `sc16`), a condition 0..15 (`cc`), a loop kind 0..2 (`loop`), always argument 1.
 * - gates: no gate handler's entry is a label or a HANDLERS entry; DEMON has no file.
 * - parity (needs the user's files): per overlay, the coverage-guided scripts of ovr-explore.ts on both paths (ml-parity `play`), every segment of every
 *   listed handler (and of the miss path when generated) reached; null control: one segment's count + 1 is caught; saves at an overlay key wait load on both paths.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { OVR_CODE, DISPATCH, parseOvr } from '../ovr';
import { handlerEntries } from './gen-handlers';
import { DSEG } from '../x86';
import { EXT, ovrDbg, RUN_DSEG, type OvrModule } from './ovr-rt';
import { PORTS } from '../screen-ports';
import { OVR } from './handlers/index';
import { GATE_HANDLERS, GATE_OVERLAYS } from '../../mm1-on-mm2/translate/gates';
import { have, W, withImage, digest } from './ml-parity';
import { explore, parity, modules, type Scenario } from './ovr-explore';
import { Mm1Engine } from './engine';

beforeEach(() => new Promise<void>(r => setImmediate(r)));
vi.setConfig({ testTimeout: 900000 });

const DIR = resolve(__dirname, 'handlers');
const files = readdirSync(DIR).filter(f => f.endsWith('.ts'));
const HELPERS = new Set<number>([...Object.values(EXT), ...Object.keys(PORTS).map(Number)]);
const SMALL: Record<string, number> = { g8: 7, g16: 7, p8: 7, p16: 7, ea: 7, eb: 7, a8: 7, a16: 7, s1_8: 7, s1_16: 7, sc8: 7, sc16: 7, cc: 15, loop: 2 };
const OFFSET_ARG: Record<string, number> = { n: 0, ib: 0, iw: 0, ix: 0, push: 0, s: 1 };
const LISTS = new Set(['HANDLERS', 'DISPATCHER', 'MISS', 'GATE_EXITS', 'DEAD_RETURNS']);

/** the literals of `src` that break the rule (empty = the file is clean) */
export function literals(src: string): string[] {
  const sf = ts.createSourceFile('x.ts', src, ts.ScriptTarget.ES2022, true);
  const bad: string[] = [];
  const call$ = (n: ts.Node): { m: string; i: number } | null => {
    const p = n.parent;
    if (!p || !ts.isCallExpression(p)) return null;
    const c = p.expression;
    if (!ts.isPropertyAccessExpression(c) || !ts.isIdentifier(c.expression) || c.expression.text !== '$') return null;
    return { m: c.name.text, i: p.arguments.indexOf(n as ts.Expression) };
  };
  const inList = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return LISTS.has(p.name.text);
      if (!ts.isArrayLiteralExpression(p)) return false;
    }
    return false;
  };
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const p = n.parent;
      if (!((ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) && p.moduleSpecifier === n)) bad.push(`string ${n.getText()}`);
    } else if (ts.isTemplateExpression(n) || ts.isRegularExpressionLiteral(n) || ts.isBigIntLiteral(n)) bad.push(`literal ${n.getText()}`);
    else if (ts.isNumericLiteral(n)) {
      const t = n.getText(), v = Number(n.text), c = call$(n), p = n.parent;
      let ok = false;
      if (/^0x[0-9a-f]+$/.test(t)) {
        const off = v >= OVR_CODE && v <= 0xffff;
        if (off && ((ts.isCaseClause(p) && p.expression === n) || (ts.isBinaryExpression(p) && p.right === n && p.left.getText() === 'pc' && p.operatorToken.kind === ts.SyntaxKind.EqualsToken)
          || (c && OFFSET_ARG[c.m] === c.i) || inList(n))) ok = true;
        if (HELPERS.has(v) && c && (c.m === 'x' || c.m === 's') && c.i === 0) ok = true;
      } else if (/^[0-9]+$/.test(t)) {
        if (c && c.m === 'n' && c.i === 1 && v < 4096) ok = true;
        if (c && SMALL[c.m] !== undefined && c.i === 0 && v <= SMALL[c.m]) ok = true;
      }
      if (!ok) bad.push(`number ${t}${c ? ` in $.${c.m} argument ${c.i + 1}` : ''}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

describe('generated special-cell handlers', () => {
  it('literals: control flow and offsets only, in every generated file', () => {
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) expect(literals(readFileSync(resolve(DIR, f), 'utf8')), f).toEqual([]);
  });
  it('literals: null controls (a value of the game written into the code is caught)', () => {
    const ok = `import type { Cpu } from '../ovr-rt.ts';\nexport const HANDLERS: [number, number[]][] = [[0xf4e0, [0xf4e0]]];\nfunction run($: Cpu, pc: number) { switch (pc) { case 0xf4e0: $.p8(0, $.ib(0xf4e1)); $.n(0xf4e0, 2); $.a8(7, $.g8(0), $.ib(0xf4e3)); if ($.cc(4)) { pc = 0xf500; } return $.s(0x4582, 0xf4e8); } }`;
    expect(literals(ok)).toEqual([]);
    for (const bad of [ok.replace('$.ib(0xf4e3)', '6'), ok.replace('$.ib(0xf4e3)', '0x3c38'), ok.replace('$.ib(0xf4e3)', '0xf4e3'), ok.replace("$.p8(0, $.ib(0xf4e1))", "$.p8(0, 'A'.charCodeAt(0))"),
      ok.replace('$.p8(0,', '$.p8(9,'), ok.replace('$.s(0x4582', '$.s(0x1234'), ok.replace('$.n(0xf4e0, 2)', '$.n(0xf4e0, 0x2)'), ok.replace('$.ib(0xf4e1)', '$.ib(0x3bd4)')])
      expect(literals(bad).length, bad).toBeGreaterThan(0);
  });
  it('gates: never generated', () => {
    const mods = OVR as unknown as Record<string, OvrModule>;
    for (const name of GATE_OVERLAYS) expect(mods[name], name).toBeUndefined();
    for (const [name, entries] of Object.entries(GATE_HANDLERS)) {
      const src = readFileSync(resolve(DIR, name + '.ts'), 'utf8');
      for (const e of entries) {
        expect(mods[name].HANDLERS.some(([x]) => x === e), `${name} ${e.toString(16)}`).toBe(false);
        expect(src.includes(`case 0x${e.toString(16)}:`), `${name} ${e.toString(16)}`).toBe(false);
      }
    }
  });
});

describe.skipIf(!have)('gate exits (the user\'s overlays)', () => {
  it('every gate exit lies in a gate\'s span, and no generated label does', () => {
    const mods = OVR as unknown as Record<string, OvrModule>;
    let n = 0;
    for (const [name, gates] of Object.entries(GATE_HANDLERS)) {
      const o = parseOvr(name + '.OVR', new Uint8Array(readFileSync(resolve(__dirname, '../../../data/mm1/dosega', name + '.OVR'))));
      const end = OVR_CODE + o.code.length, starts = [...new Set([DISPATCH, ...handlerEntries(o)])].sort((a, b) => a - b);
      const spans = gates.map(g => [g, starts.find(x => x > g) ?? end]);
      const inGate = (a: number) => spans.some(([g, e]) => a >= g && a < e);
      const src = readFileSync(resolve(DIR, name + '.ts'), 'utf8');
      const labels = [...src.matchAll(/case (0x[0-9a-f]+):/g)].map(m => Number(m[1]));
      expect(labels.filter(inGate).map(a => a.toString(16)), name).toEqual([]);
      for (const x of mods[name].GATE_EXITS ?? []) { expect(inGate(x), `${name} ${x.toString(16)}`).toBe(true); n++; }
    }
    expect(n).toBeGreaterThan(0);
    expect(RUN_DSEG).toBe(DSEG);
  });
});

/** the overlays the default run checks (bounded: small ones whose search runs in seconds, a castle, a dungeon level; a town's search runs for a minute or
 *  more without yielding, which starves vitest's RPC); OVR_PARITY=all or NAME,... for more (the full check is the grading run, grade-handlers.ts) */
const NAMES = Object.keys(modules).sort();
// (CAVE1 left out 2026-12-13: its search reaches phase 3 and runs ~8 min; OVR_PARITY=CAVE1 runs it)
const DEFAULT = ['PP3', 'UDRAG2', 'ENF1'];
const ONLY = process.env.OVR_PARITY === 'all' ? NAMES : process.env.OVR_PARITY?.split(',') ?? DEFAULT;
describe.skipIf(!have)('generated handlers equal the image run (coverage-guided scripts per overlay)', () => {
  for (const name of NAMES) {
    it.skipIf(!ONLY.includes(name))(name, async () => {
      const sc = explore(name);
      // (the worker yields between scripts: a long synchronous run starves vitest's RPC)
      for (const s of sc) { parity(s); await new Promise(r => setImmediate(r)); }
      const hit = new Set(sc.flatMap(s => s.hits)), mod = modules[name];
      for (const [e, ns] of mod.HANDLERS) expect(ns.filter(n => !hit.has(n)).map(n => n.toString(16)), `${name} ${e.toString(16)}: segments not reached`).toEqual([]);
      if (mod.MISS_OK) expect(mod.MISS.filter(n => !hit.has(n)).length, `${name} miss path`).toBe(0);
    });
  }
  it('a refused step that ends in the party\'s death after an overlay key: the blocked mark after the death screen\'s texts, the chained arrival\'s keyboard policy', () => {
    // CAVE2: a slide (a chained arrival, so `mykbhit` answers a key at once), then a key at the handler's wait walks into a wall and the party dies
    expect(modules.CAVE2.HANDLERS.some(([e]) => e === 0xf505)).toBe(true);           // the slide's handler is generated (else both paths run the image)
    for (const key of [0x0d, 0x1b]) {
      const s: Scenario = { name: 'CAVE2', seed: 11, cell: 71, facing: 0, prep: 0, pre: 0, cmds: [{ kind: 'goto', x: 7, y: 4, facing: 0 }, { kind: 'key', key, polls: 6 }], hits: [] };
      const { a } = parity(s);
      expect(a.event?.kind).toBe('dead');
    }
  });
  it('null control: one instruction more in one segment is caught', () => {
    const sc = explore('SORPIGAL', { seeds: [11], widen: false }).find(s => s.cmds.length > 1)!;
    const at = sc.hits.find(h => !modules.SORPIGAL.DISPATCHER.includes(h))!;
    ovrDbg.extra = a => (a === at ? 1 : 0);
    try { expect(() => parity(sc)).toThrow(); } finally { ovrDbg.extra = undefined; }
  });
  it('saves at an overlay key wait load on both paths and play on equally', () => {
    let n = 0;
    for (const s of explore('SORPIGAL', { seeds: [11], widen: false })) {
      const { a, b } = parity(s);
      if (!(a.mode === 'event' && (a.event?.waitAt ?? 0) >= OVR_CODE)) continue;
      const x = Mm1Engine.restore(W(), Mm1Engine.save(a)), y = withImage(() => Mm1Engine.restore(W(), Mm1Engine.save(b)));
      for (const k of [0x1b, 0x59, 0x4e, 0x31, 0x0d]) {
        const ex = Mm1Engine.step(x, [{ kind: 'key', key: k, polls: 1 }]), ey = withImage(() => Mm1Engine.step(y, [{ kind: 'key', key: k, polls: 1 }]));
        expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
        expect(digest(x)).toEqual(digest(y));
      }
      if (++n >= 4) break;
    }
    expect(n).toBeGreaterThan(0);
  });
});

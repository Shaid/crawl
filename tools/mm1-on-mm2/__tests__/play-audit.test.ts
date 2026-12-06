/**
 * MM1 on the MM2 engine, R7 play audit (docs/mm1-on-mm2/play-audit-2026-12.md): regression tests for the audit's fixes.
 * - The shell's static import graph (tools/remake/engines.ts down, every title's entry) holds no Node built-in: R4's town.ts imported the Node exporter
 *   tools/mm1/export-events.ts, whose module body calls node:path and reads `process`, so the browser shell stopped at load for every title (finding 1).
 * - The browser-safe town-table reader equals the exporter's (with the user's MM.EXE; skips without data/).
 * - The fuzzer drives the mode (tools/mm1-on-mm2/fuzzer.ts) for a short seeded run without findings (with both titles' files).
 * Numbers only; no game text.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { townTables as browserTables } from '../town-tables';
import { townTables as exporterTables } from '../../mm1/export-events';
import { haveBoth, builtWorld } from '../node-files';
import { m1m2ModalKey } from '../keys';
import { M1m2Engine } from '../shell-entry';
import { Mm2Engine, type Mm2State, type Mm2View, type Mm2Cmd } from '../../mm2/remake/engine';
import { charPtr } from '../../mm2/rules';
import { RETAIL_DIR as MM1_DIR } from '../../mm1/remake/node-files';

const ROOT = resolve(__dirname, '../../..');

/** the files a module statically imports (value imports and re-exports; `import type` and dynamic `import()` are left out), relative ones resolved */
export function staticImports(file: string): { rel: string[]; bare: string[] } {
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const rel: string[] = [], bare: string[] = [];
  const re = /(?:^|;|\n)\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g;
  for (let m; (m = re.exec(src));) {
    const spec = m[1];
    if (!spec.startsWith('.')) { bare.push(spec); continue; }
    let p = resolve(dirname(file), spec);
    if (!/\.(ts|js|json)$/.test(p)) p = existsSync(p + '.ts') ? p + '.ts' : resolve(p, 'index.ts');
    rel.push(p);
  }
  return { rel, bare };
}

describe('R7: the browser shell imports no Node built-in', () => {
  it('no module reachable from the shell registry imports node:* / fs / path / zlib', () => {
    const seen = new Set<string>(), bad: string[] = [], todo = [resolve(ROOT, 'tools/remake/engines.ts')];
    while (todo.length) {
      const f = todo.pop()!;
      if (seen.has(f) || !f.endsWith('.ts')) continue;
      seen.add(f);
      const { rel, bare } = staticImports(f);
      for (const b of bare) if (/^node:|^(fs|path|zlib|os|child_process)$/.test(b)) bad.push(`${f.slice(ROOT.length + 1)} imports ${b}`);
      todo.push(...rel);
    }
    expect(seen.has(resolve(ROOT, 'tools/mm1-on-mm2/town.ts'))).toBe(true);   // the walk reaches the port layer
    expect(bad).toEqual([]);
  });
  it('null control: the walk sees a Node import (the exporter itself)', () => {
    expect(staticImports(resolve(ROOT, 'tools/mm1/export-events.ts')).bare).toContain('node:path');
  });
});

describe.skipIf(!haveBoth())('R7: town tables (user data)', () => {
  it('the browser-safe reader equals the exporter\'s', () => {
    const img = new Uint8Array(readFileSync(resolve(MM1_DIR, 'MM.EXE'))).subarray(0x200);
    expect(browserTables(img)).toEqual(exporterTables(img));
  });
});

describe.skipIf(!haveBoth())('R7: the fuzzer drives the mode (user data, small budget)', () => {
  it('a short seeded run reaches the front end and play with no exception', async () => {
    const { m1m2Driver } = await import('../fuzzer');
    const { fuzz } = await import('../../mm-classic/fuzz');
    const r = fuzz(m1m2Driver(), { seed: 7, steps: 150, episode: 75, regionEvery: 0, saveEvery: 11 });
    expect(r.findings.filter(f => f.kind === 'exception' || f.kind === 'saveload')).toEqual([]);
    expect(Object.keys(r.modes).some(m => m === 'front')).toBe(true);
    expect(Object.keys(r.modes).some(m => m === 'explore')).toBe(true);
  }, 300_000);
});

describe('R7: Enter continues at game over (the walker view\'s keys)', () => {
  const view = (o: Partial<Mm2View>) => ({ mode: 'explore', gameOver: false, ...o }) as Mm2View;
  it('Enter answers the game-over wait; other keys are not taken there', () => {
    expect(m1m2ModalKey('Enter', view({ mode: 'over', gameOver: true }))).toEqual({ kind: 'answer', key: 0x0d });
    expect(m1m2ModalKey('NumpadEnter', view({ mode: 'over', gameOver: true }))).toEqual({ kind: 'answer', key: 0x0d });
    expect(m1m2ModalKey('Space', view({ mode: 'over', gameOver: true }))).toBeNull();
    expect(m1m2ModalKey('Escape', view({ mode: 'over', gameOver: true }))).toBeNull();
  });
  it('null control: outside game over the MM2 modal keys are unchanged', () => {
    expect(m1m2ModalKey('Enter', view({ mode: 'event' }))).toEqual({ kind: 'answer', key: 0x20 });
    expect(m1m2ModalKey('Enter', view({ mode: 'explore' }))).toBeNull();
  });
  it.skipIf(!haveBoth())('a wiped party: Enter (the view\'s command) reaches the inn\'s roster screen; the old key map\'s round is refused', () => {
    const w = builtWorld({ roster: 'mm2' });
    const st = M1m2Engine.newGame(w, 3, { front: false, screen: 0, party: [0, 1, 2, 3, 4, 5] }) as Mm2State;
    const run = (c: Mm2Cmd) => M1m2Engine.step(st, [c]);
    run({ kind: 'encounter' });
    for (let i = 0; i < 6; i++) st.mem.w16(charPtr(st.mem, i) + 0x5e, 1);
    run({ kind: 'prompt', choice: 'attack' });
    for (let i = 0; i < 80 && st.mode === 'battle'; i++) { for (let k = 0; k < 6; k++) st.mem.w16(charPtr(st.mem, k) + 0x5e, Math.min(1, st.mem.r16(charPtr(st.mem, k) + 0x5e))); run({ kind: 'round' }); }
    const v = Mm2Engine.view(st);
    expect(v.gameOver).toBe(true);
    expect(run({ kind: 'round' }).some(e => e.what === 'refused')).toBe(true);   // what Enter used to send
    run(m1m2ModalKey('Enter', v)!);
    expect(st.mode).toBe('front');
    expect(Mm2Engine.view(st).front?.screen).toBe('inn');
  }, 300_000);
});

describe.skipIf(!haveBoth())('R7: no MM1 monster is immune to weapons (user data)', () => {
  it('every record converted from MM1 has mres bit 2 clear; MM1 itself has resist bit 2 on many (null control)', async () => {
    const { mm2World, mm1Data } = await import('../node-files');
    const { mm1MonsterRec, mm2MonsterRecord, MM1_MONSTER_COUNT } = await import('../content');
    const w = builtWorld(), tpl = mm2World().monstersRaw;
    let converted = 0, immune = 0;
    for (let i = 0; i < w.monstersRaw.length / 26; i++) {
      const a = w.monstersRaw.subarray(i * 26, i * 26 + 26), b = tpl.subarray(i * 26, i * 26 + 26);
      if (a.every((x, k) => x === b[k])) continue;
      converted++;
      if (a[0x19] & 4) immune++;
    }
    expect(converted).toBeGreaterThan(190);
    expect(immune).toBe(0);
    // null control: MM1's resist mask has bit 2 on many monsters (what R4 copied into the weapon-immunity bit)
    const mm1 = Array.from({ length: MM1_MONSTER_COUNT }, (_, k) => mm1MonsterRec(mm1Data().exe, k));
    expect(mm1.filter(m => m.resist & 4).length).toBeGreaterThan(50);
    expect(mm1.every(m => (mm2MonsterRecord(m, 1, tpl.subarray(0, 26))[0x19] & 4) === 0)).toBe(true);
  }, 300_000);
});

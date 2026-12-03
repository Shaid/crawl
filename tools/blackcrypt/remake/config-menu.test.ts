import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMenuExe, menuTrace, type MenuMsg, type MenuExe } from './menu-screen';
import { parseConfig, configTrace, ConfigMenu, type ConfigDef } from './config-menu';

// Harness: rules_oracle/vectors_menu.json.gz family `config` (make_vectors_menu.py: BlackCrypt's LAB_007C run for real in oracle_menu on the user's executable). The vectors
// hold hashes, counts, the configuration bytes (key codes the generator chose) and nothing of the game; the port reads its strings from the user's file, so the trace tests
// skip without it. game-rules 31.
const here = dirname(fileURLToPath(import.meta.url));
type Tok = [number | 'k', number, number?];
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_menu.json.gz'))).toString()) as {
  cases: { kind: string; cfg?: string; file?: string; open?: number; batches: Tok[][]; batches2?: [number, number, number][][]; trace: string }[] };
const C = V.cases.filter(c => c.kind === 'config');
const exePath = resolve(here, '../../../data/blackcrypt/amiga/BlackCrypt');
const exe: MenuExe | null = existsSync(exePath) ? parseMenuExe(new Uint8Array(readFileSync(exePath))) : null;
const def: ConfigDef | null = exe ? parseConfig(exe) : null;
const hexb = (h: string) => Uint8Array.from(h.match(/../g)!.map(x => parseInt(x, 16)));
const msgs = (b: Tok[][]): MenuMsg[][] => b.map(bt => bt.map(t => (t[0] === 'k' ? { x: 0, y: 0, code: t[1], cls: 0x400 } : { x: t[0], y: t[1], code: t[2]!, cls: 8 })));
/** a case's trace: the configuration menu, then (some cases) menu 1 on the same machine */
function trace(c: (typeof C)[number], patch?: (m: ConfigMenu) => void): string {
  const t = configTrace(exe!, def!, hexb(c.cfg!), c.file === '-' ? null : hexb(c.file!), !!c.open, msgs(c.batches), patch);
  if (!c.batches2 || t.endsWith('E')) return t;
  // menu 1 after it: the menu screen's machine carries the working palette (zero after the fade out) and a cleared bitmap, as a fresh machine has
  const m1 = menuTrace(exe!, [{ kind: 'menu', menu: 1, cfg: 1, batches: c.batches2.map(bt => bt.map(([x, y, code]) => ({ x, y, code }))) }]);
  return `${t} ${m1}`;
}

describe('BlackCrypt configuration menu (LAB_007C, LAB_0067), game-rules 31', () => {
  it('the vectors are hashes, counts and generated key codes only', () => {
    expect(C.length).toBeGreaterThanOrEqual(40);
    for (const c of C) expect(c.trace).toMatch(/^([tTWxEorw][0-9a-f.]*\s?)+$/);
    expect(C.some(c => / w[0-9a-f]{16}/.test(c.trace))).toBe(true);
    expect(C.some(c => / o1 r /.test(` ${c.trace} `))).toBe(true);
    expect(C.some(c => / o0 /.test(` ${c.trace} `))).toBe(true);
  });
  it.skipIf(!def)('the strings are found where the code points (13 + 6 binding lines)', () => {
    expect(def!.lines).toHaveLength(6);
    expect(new Set([def!.title, def!.define, def!.ptrOn, def!.ptrOff, def!.save, def!.load, def!.exit, def!.blank, def!.refused]).size).toBe(9);
  });
  it.skipIf(!def)('every case: the screen and palette at each WaitTOF, the batches, the file calls and the configuration at the return are the routine\'s', () => {
    for (const c of C) expect(trace(c), JSON.stringify(c.batches)).toBe(c.trace);
  });
  it.skipIf(!def)('null controls: each fails the vectors', () => {
    const fails = (p: (m: ConfigMenu) => void) => (C.some(c => trace(c, p) !== c.trace) ? 1 : 0);
    // exit keeps the changes (the code restores the copy made at the start)
    expect(fails(m => { const r = m.run.bind(m); m.run = function* () { const snap: Uint8Array[] = []; const g = r(); let x = g.next(); while (!x.done) { snap.push(m.cfg.slice()); x = g.next(yield x.value); } if (x.value === 1 && snap.length) m.cfg.set(snap[snap.length - 1]); return x.value; }; })).toBe(1);
    // F1-F5 accepted as keys
    expect(fails(m => { const k = m.keys.bind(m); m.keys = function* () { const g = k(); let x = g.next(); while (!x.done) { let inp = yield x.value; if (Array.isArray(inp)) inp = inp.map((q: MenuMsg) => (q.cls === 0x400 && q.code >= 0x50 && q.code <= 0x54 ? { ...q, code: q.code + 0x20 } : q)); x = g.next(inp); } }; })).toBe(1);
  });
});

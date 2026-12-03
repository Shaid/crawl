import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMenuExe, menuTrace, MenuMachine, MenuClock, codeHunk, type MenuMsg, type MenuExe } from './menu-screen';

// Harness: rules_oracle/vectors_menu.json.gz (make_vectors_menu.py: BlackCrypt's LAB_005F / LAB_008A run for real in oracle_menu on the user's executable). The vectors hold
// hashes, counts and synthetic page lines only; the port reads the font, border, palette and menu texts from the user's file, so the trace tests skip without it. game-rules 26.
const here = dirname(fileURLToPath(import.meta.url));
type B = [number, number, number][][];
const VA = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_menu.json.gz'))).toString()) as {
  offsets: Record<string, number>;
  cases: { kind: 'menu' | 'page' | 'seq' | 'chain' | 'config'; menu?: number; cfg?: number; word?: number; ptr?: number; lines?: string[]; batches: B; batches2?: B; trace: string;
    calls?: { kind: 'menu' | 'page'; menu?: number; cfg?: number; word?: number; ptr?: number; lines?: string[]; batches: B }[] }[] };
// the configuration menu's family (game-rules 31) is tested in config-menu.test.ts
const V = { ...VA, cases: VA.cases.filter(c => c.kind !== 'config') };
const exePath = resolve(here, '../../../data/blackcrypt/amiga/BlackCrypt');
const exe: MenuExe | null = existsSync(exePath) ? parseMenuExe(new Uint8Array(readFileSync(exePath))) : null;
const msgs = (b: B): MenuMsg[][] => b.map(bt => bt.map(([x, y, code]) => ({ x, y, code })));
const enc = (s: string) => new TextEncoder().encode(s);
function calls(c: (typeof V.cases)[number]): Parameters<typeof menuTrace>[1] {
  if (c.kind === 'menu') return [{ kind: 'menu', menu: c.menu!, cfg: c.cfg!, batches: msgs(c.batches) }];
  if (c.kind === 'page') return [{ kind: 'page', word: c.word!, ptr: c.ptr!, lines: c.lines!.map(enc), batches: msgs(c.batches) }];
  if (c.kind === 'chain') return c.calls!.map(k => (k.kind === 'menu' ? { kind: 'menu' as const, menu: k.menu!, cfg: k.cfg!, batches: msgs(k.batches) } : { kind: 'page' as const, word: k.word!, ptr: k.ptr!, lines: k.lines!.map(enc), batches: msgs(k.batches) }));
  return [{ kind: 'page', word: 1, ptr: 0, lines: c.lines!.map(enc), batches: msgs(c.batches) }, { kind: 'menu', menu: 3, cfg: c.cfg!, batches: msgs(c.batches2!) }];
}
const failing = (patch: (m: MenuMachine) => void) => (V.cases.some(c => menuTrace(exe!, calls(c), patch) !== c.trace) ? 1 : 0);

describe('BlackCrypt menu screen (LAB_005F, LAB_008A), game-rules 26', () => {
  it('the vectors are hashes, counts and synthetic lines only', () => {
    for (const c of V.cases) expect(c.trace).toMatch(/^([tTWxE][0-9a-f.]*\s?)+$/);
    expect(V.cases.length).toBeGreaterThanOrEqual(80);
    expect(V.cases.some(c => c.trace.endsWith('E'))).toBe(true);   // presses the wait ignores (the page's rows 18..24, items past the count)
    expect(V.cases.filter(c => c.kind === 'chain').length).toBeGreaterThanOrEqual(24);   // the game menu's orders (game-rules 28)
  });
  it('a file that is not a hunk executable is refused', () => {
    expect(codeHunk(new Uint8Array(64))).toBeNull();
    expect(parseMenuExe(new Uint8Array(4096))).toBeNull();
  });
  it.skipIf(!exe)('every case: the screen and palette at each WaitTOF, the batches taken and the answer are the routine\'s', () => {
    for (const c of V.cases) expect(menuTrace(exe!, calls(c)), JSON.stringify(c.batches)).toBe(c.trace);
  }, 60000);
  it.skipIf(!exe)('the save-slot menu (3): 5 slots and cancel with the configuration byte set, 2 and cancel without', () => {
    expect(exe!.menus.get(3)!.count).toEqual([3, 6]);
    expect([...exe!.menus.keys()].sort()).toEqual([1, 2, 3, 4, 6]);
  });
  it.skipIf(!exe)('null control: an odd row accepted as an item disagrees', () => {
    expect(failing(m => { m.clickWait = function* (n: number) { let d4 = 0; while (!d4) { const b = (yield 'wait') ?? []; for (const x of b) { if (x.code !== 0x68) continue; const col = x.x >> 3, d2 = (x.y >> 3) - 8; if (col < 9 || col > 31) { if (n === 10) d4 = 1; continue; } const it = d2 >> 1; if (it >= 0 && it < n) d4 = it + 1; } } return d4; }; })).toBeGreaterThan(0);
  });
  it.skipIf(!exe)('null control: the border not mirrored disagrees', () => {
    expect(failing(m => { m.border = function (this: MenuMachine) { const c = this.exe.code; let g = 35; for (let p = this.exe.borderA; ; p += 2) { if (c[p] & 0x80) { if (!c[p + 1]) break; g = c[p + 1]; continue; } this.glyph(c[p], c[p + 1], g); } }; })).toBeGreaterThan(0);
  });
  it.skipIf(!exe)('null control: the click prompt on every page (also message word 1) disagrees', () => {
    expect(failing(m => { const page = m.page.bind(m); m.page = (l, w, i) => page(l, w === 1 ? 0 : w, i); })).toBeGreaterThan(0);
  });
  it.skipIf(!exe)('the real-time driver: one step per blank, a press queued during the fade-in counts at the wait', () => {
    const m = new MenuMachine(exe!); const q: MenuMsg[] = [];
    const clk = new MenuClock(m, m.menu(3, 1), q, 20);
    clk.press({ x: 100, y: 8 * 10 + 3, code: 0x68 });   // item 2, pressed before the fade-in ends
    for (let i = 0; i < 31; i++) clk.advance(20);
    expect(clk.done).toBe(false);
    for (let i = 0; i < 40; i++) clk.advance(20);
    expect(clk.done).toBe(true); expect(clk.result).toBe(2);
    expect([...m.shown].every(v => v === 0)).toBe(true);   // faded out
  });
});

describe('the ending\'s save menu answer (FORCEHAMMER +0x7E5E..+0x7E92, code)', () => {
  it('configuration byte 0: items 1 / 2 save as A / B, 3 cancels; byte 1: items 1..5 save as A..E, 6 cancels', async () => {
    const { menuSaves, slotLetter } = await import('./ending-view');
    expect([1, 2, 3].map(r => menuSaves(r, 0))).toEqual([true, true, false]);
    expect([1, 2, 3, 4, 5, 6].map(r => menuSaves(r, 1))).toEqual([true, true, true, true, true, false]);
    expect([1, 2, 5].map(slotLetter)).toEqual(['A', 'B', 'E']);
    // null control: answer 3 read as a slot on a floppy configuration would save game C, which the floppy menu does not offer
    expect(menuSaves(3, 0)).not.toBe(true);
  });
});

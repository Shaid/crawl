import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCreation, creationTrace, creationFlow, CreationMachine, overlayHunks, type CgEvent, type CreationExe } from './creation';
import { checkDraft } from './chargen';
import type { MenuMsg } from './menu-screen';

// Harness: rules_oracle/vectors_chargen.json.gz (make_vectors_chargen.py: bcdfp's LAB_0068 / LAB_0059 run for real in oracle_chargen on the user's bcdfp / bcdfo). The
// vectors hold events (codes, region ids, raw keys, points), hashes and template numbers only; the port reads the art, fonts, tables and palette from the user's files,
// so the trace tests skip without them. game-rules 32.
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, '../rules_oracle/vectors_chargen.json.gz'))).toString()) as { cases: { events: number[][]; out: string }[] };
const dir = resolve(here, '../../../data/blackcrypt/amiga');
const exe: CreationExe | null = existsSync(resolve(dir, 'bcdfp')) && existsSync(resolve(dir, 'bcdfo'))
  ? parseCreation(new Uint8Array(readFileSync(resolve(dir, 'bcdfp'))), new Uint8Array(readFileSync(resolve(dir, 'bcdfo')))) : null;
const evs = (e: number[][]): CgEvent[] => e.map(([code, data, x, y, qual]) => ({ code, data, x, y, qual }));
const failing = (patch: (m: CreationMachine) => void) => (V.cases.some(c => creationTrace(exe!, evs(c.events), patch) !== c.out) ? 1 : 0);

describe('bcdfp character creation (LAB_0068, LAB_0059), game-rules 32', () => {
  it('the vectors are events, hashes and numbers only', () => {
    for (const c of V.cases) expect(c.out).toMatch(/^([SwFCBLXPE][0-9a-f.]*\s?)+$/);
    expect(V.cases.length).toBeGreaterThanOrEqual(200);
    expect(V.cases.some(c => c.out.endsWith('E'))).toBe(true);
    expect(V.cases.filter(c => c.out.includes(' X')).length).toBeGreaterThanOrEqual(150);
  });
  it('a file that is not the overlay is refused', () => {
    expect(overlayHunks(new Uint8Array(64))).toBeNull();
    expect(parseCreation(new Uint8Array(4096), new Uint8Array(63010))).toBeNull();
  });
  it.skipIf(!exe)('reads the tables the code points to', () => {
    const x = exe!;
    expect(x.regions.map(r => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(x.descs.length).toBe(23); expect(x.keys.length).toBe(26); expect(new Set(x.keys).size).toBe(26);
    expect(x.arrows.length).toBe(10); expect(x.bands.map((b, i) => b - x.bands[0] - 49 * i)).toEqual([0, 0, 0, 0]);
    // the templates are the numbers of game-rules 1.3 (stats, pool 25, minimums = stats, portrait base 9k)
    const m = new CreationMachine(x);
    for (let c = 0; c < 4; c++) { expect(m.word(c, 5)).toBe(25); expect(m.word(c, 11)).toBe(9 * c); for (let k = 0; k < 5; k++) expect(m.word(c, 6 + k)).toBe(m.word(c, k)); }
  });
  it.skipIf(!exe)('every case equals the oracle: each swap\'s screen, the effect calls, the events taken, the templates at the end', { timeout: 60_000 }, () => {
    const bad = V.cases.filter(c => creationTrace(exe!, evs(c.events)) !== c.out);
    if (bad.length) { const c = bad[0]; const got = creationTrace(exe!, evs(c.events)).split(' '), want = c.out.split(' '); const i = got.findIndex((t, k) => t !== want[k]); expect({ at: i, got: got.slice(Math.max(0, i - 3), i + 3), want: want.slice(Math.max(0, i - 3), i + 3) }).toEqual({}); }
    expect(bad.length).toBe(0);
  });
  it.skipIf(!exe)('null controls: each altered rule fails some case', () => {
    // raise up to 19 only; lower to one above the minimum; a shift Backspace removing one letter; the cursor box one pixel wider; the portrait unmasked
    expect(failing(m => { const r = m.raise.bind(m); m.raise = k => { if (m.word(m.cur, k) < 19) r(k); }; })).toBeGreaterThan(0);
    expect(failing(m => { const l = m.lower.bind(m); m.lower = k => { if (m.word(m.cur, k) > m.word(m.cur, 6 + k) + 1) l(k); }; })).toBeGreaterThan(0);
    expect(failing(m => { const b = m.backspace.bind(m); m.backspace = () => b(0); })).toBeGreaterThan(0);
    expect(failing(m => { const r = m.rect.bind(m); m.rect = (x, y, w, h, c) => r(x, y, w === 3 ? 4 : w, h, c); })).toBeGreaterThan(0);
    expect(failing(m => { m.portrait = (t, x, y) => m.blitDesc({ ...m.exe.portrait, src: 0x60 + t * 0x240, mask: 0x5160 }, x, y); })).toBeGreaterThan(0);
  }, 120_000);
  it.skipIf(!exe)('the flow: presses become region events, keys become raw-key events, the enter button returns the party the remake can start', () => {
    const m = new CreationMachine(exe!);
    const reg = (id: number) => exe!.regions.find(r => r.id === id)!;
    const at = (id: number, dx = 2, dy = 2): MenuMsg => ({ x: reg(id).x + dx, y: reg(id).y + dy, code: 0x68 });
    const key = (raw: number, qual = 0): MenuMsg => ({ x: 0, y: 0, code: raw, cls: 0x400, qual });
    const [ax, ay] = exe!.arrows[1];   // raise STR
    const batches: MenuMsg[][] = [
      [key(0x41, 1)], [key(exe!.keys[1]), key(exe!.keys[14]), { ...key(exe!.keys[1]), code: exe!.keys[1] | 0x80 }],   // clear the name, type two letters (and a release)
      [at(3)], [{ x: reg(10).x + ax + 3, y: reg(10).y + ay + 3, code: 0x68 }, { x: reg(10).x + ax + 3, y: reg(10).y + ay + 3, code: 0xe8 }],
      [{ x: 319, y: 199, code: 0x68 }], [key(0x44)], [key(0x41, 2)], [at(15)],
    ];
    const g = creationFlow(m); let inp: MenuMsg[] | undefined, bi = 0, tofs = 0, res: ReturnType<typeof m.party> | null = null;
    for (let guard = 0; guard < 10000; guard++) {
      const r = g.next(inp); inp = undefined;
      if (r.done) { res = r.value; break; }
      if (r.value === 'tof') tofs++; else inp = batches[bi++];
    }
    expect(res).not.toBeNull(); expect(bi).toBe(batches.length);
    expect(tofs).toBeGreaterThan(64);   // two fades of 16 steps x 2 blanks, and the swaps
    const p = res!;
    expect(p[0].name).toBe('BO'); expect(p[0].stats[0]).toBe(15); expect(p[0].portrait).toBe(2);
    expect(p[1].name).toBe('');   // a shifted Backspace cleared the Cleric's name: the original leaves with it
    p.forEach((d, k) => expect(checkDraft(k, d)).toEqual([]));
  });
  it.skipIf(!exe)('the copper effect: the cursor colour blinks from the current band down', () => {
    const m = new CreationMachine(exe!);
    const run = m.run(); for (let i = 0; i < 200; i++) { const r = run.next(); if (!r.done && r.value === 'event') break; }
    for (let i = 0; i < 1; i++) m.vblank();
    expect(m.cop.lines[0]).toBe(exe!.bands[0]);
    let lit = 0; for (let i = 0; i < 200; i++) { m.vblank(); if (m.cop.lit) lit++; }
    expect(lit).toBeGreaterThan(100); expect(lit).toBeLessThan(150);   // 26 of every 41 blanks
  });
});
